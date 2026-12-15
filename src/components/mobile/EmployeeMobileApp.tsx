import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { jsPDF } from 'jspdf';
import {
  AlarmClock,
  ArrowLeft,
  ArrowUpCircle,
  Bell,
  BellOff,
  BellRing,
  Calendar,
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Circle,
  Clock,
  CloudUpload,
  CreditCard,
  Download,
  Edit3,
  Eye,
  FileText,
  IdCard,
  KeyRound,
  LayoutGrid,
  ListTodo,
  Lock,
  LogIn,
  LogOut,
  Navigation,
  Plus,
  Receipt,
  RefreshCw,
  Search,
  Trash2,
  Volume2,
  VolumeX,
  WifiOff,
  X,
} from 'lucide-react';
import {
  AttendanceLog,
  CompanyProfile,
  DEFAULT_TODO_TASK_TYPES,
  Employee,
  EmployeeClaim,
  EmployeeClaimLine,
  EmployeeLeave,
  EmployeeLoan,
  HrMobileConfig,
  LeaveAssignment,
  LeaveType,
  PayrollRun,
  TodoCategory,
  TodoItem,
  TodoPriority,
  todayIso,
} from '../../types/cms';
import {
  formatDisplayUsername,
  mapAuthErrorMessage,
} from '../../firebase';
import {
  DEFAULT_HR_MOBILE_CONFIG,
  changeAppCredentialPassword,
  deleteTodoItem,
  markTodoNotified,
  recordEmployeeLeave,
  requestEmployeeLoanFromMobile,
  saveTodoItem,
  snoozeTodoNotification,
  submitEmployeeClaim,
  submitMobilePunch,
  toggleTodoStatus,
  updateEmployeeAvatarSelf,
  withdrawEmployeeClaim,
  withdrawEmployeeLeaveSelf,
} from '../../services/cmsActions';
import {
  computeTriggeredTodoAlerts,
  dispatchBrowserNotification,
  getBrowserNotificationPermission,
  loadNotificationPrefs,
  playAlertChime,
  requestBrowserNotificationPermission,
  saveNotificationPrefs,
} from '../../services/notifications';
import { useOnlineStatus } from '../../hooks/usePWAInstall';
import { OfflineIndicator, PWAInstallButton } from '../PWAInstallButton';
import { APP_ICON_URL, DEFAULT_COMPANY_LOGO_URL } from '../PrintTemplates';

export type MobileTab = 'today' | 'tasks' | 'leave' | 'days' | 'menu' | 'pay' | 'loans' | 'claims' | 'idcard';
export type MobileLang = 'en' | 'ur';
type IdCardTheme = 'Horizon' | 'Slate' | 'Paper';

interface OfflinePunchItem {
  localId: string;
  action: 'in' | 'out';
  date: string;
  timeHHMM: string;
  timeIso: string;
  lat?: number;
  lng?: number;
  distanceMeters?: number;
  accuracyMeters?: number;
  locationStatus: 'At Office' | 'Outside' | 'No GPS';
  locationLabel: string;
  punchOutReason?: string;
}

interface GpsState {
  status: 'acquiring' | 'ready' | 'error';
  lat?: number;
  lng?: number;
  accuracyMeters?: number;
  distanceMeters?: number;
  inGeofence: boolean;
  errorMsg?: string;
}

interface EmployeeMobileAppProps {
  uid: string;
  employee: Employee;
  mobileConfig: HrMobileConfig | null;
  companyProfile?: CompanyProfile | null;
  attendance: AttendanceLog[];
  payrolls: PayrollRun[];
  loans: EmployeeLoan[];
  leaveTypes: LeaveType[];
  leaveAssignments: LeaveAssignment[];
  employeeLeaves: EmployeeLeave[];
  claims: EmployeeClaim[];
  todos?: TodoItem[];
  activeUsername?: string;
  onSignOut: () => void;
  isAdminPreview?: boolean;
  allEmployees?: Employee[];
  onSwitchPreviewEmployee?: (employeeId: string) => void;
  onExitMobilePreview?: () => void;
}

const LABELS = {
  en: {
    goodMorning: 'Good morning',
    goodAfternoon: 'Good afternoon',
    goodEvening: 'Good evening',
    tabs: {
      today: 'Today',
      tasks: 'To-Do',
      leave: 'Leaves',
      days: 'Days',
      menu: 'Menu',
      pay: 'Pay',
      loans: 'Loans',
      claims: 'Claims',
      idcard: 'ID Card',
    },
    moreServices: 'Services & Records',
    preferencesAndSecurity: 'Preferences & Account',
    backToMenu: 'Menu',
    punchesToday: "Today's punches",
    shift: 'Shift',
    worked: 'worked',
    notPunchedYet: 'Not punched in yet',
    atWorkSince: 'At work since',
    checkedOutAt: 'Checked out at',
    holdToPunchIn: 'Hold to punch in',
    holdToPunchOut: 'Hold to punch out',
    holdHint: 'Keep your finger on the button until it fills',
    punchInInstead: 'Punch in instead',
    punchOutInstead: 'Punch out instead',
    saveOfflineToggle: 'Log offline & sync later',
    syncNow: 'Sync offline punches',
    refresh: 'Refresh',
    acquiringGps: 'Checking GPS location...',
    gpsDenied: 'GPS unavailable — punch allowed with No GPS tag',
    outsideOffice: 'Outside',
    atOfficePrefix: 'At',
    fromOffice: 'from',
    accuracy: 'accuracy',
    todaysLog: "Today's punch log",
    noPunchesToday: 'No punches recorded today yet.',
    myTodosTitle: 'My To-Do List',
    openTasks: 'Open',
    dueToday: 'Due today',
    overdue: 'Overdue',
    done: 'Done',
    all: 'All',
    quickAddPlaceholder: 'Add a task for yourself...',
    addTask: 'Add',
    newTaskBtn: '+ New task',
    searchTasksPlaceholder: 'Search my tasks...',
    noTasksFound: 'No tasks match this filter. Tap + New task to create one.',
    assignedByHr: 'Assigned',
    personalTask: 'Personal',
    markDone: 'Done',
    snooze15: 'Snooze 15m',
    notifyMe: 'Notification reminder',
    taskRemindersTitle: 'Task Reminders Due',
    hrUpdatesTitle: 'HR & Payroll Updates',
    viewAllTasks: 'Open To-Do',
    present: 'Present',
    absent: 'Absent',
    halfDay: 'Half day',
    leave: 'Leave',
    late: 'Late',
    latestPayslip: 'Latest payslip',
    netSalary: 'Net salary',
    paid: 'Paid',
    notPaidYet: 'Not paid yet',
    earnings: 'Earnings',
    deductions: 'Deductions',
    view: 'View',
    pdf: 'PDF',
    allPayslips: 'ALL PAYSLIPS',
    balance: 'BALANCE',
    applyForLeave: '+ Apply for leave',
    myApplications: 'MY APPLICATIONS',
    withdraw: 'Withdraw',
    waiting: 'Waiting',
    toBePaid: 'To be paid',
    paidThisYear: 'Paid this year',
    newClaim: '+ New claim',
    myClaims: 'MY CLAIMS',
    requestLoan: '+ Request Advance / Loan',
    savePicture: 'Save picture',
    takePhoto: 'Take photo',
    tapToFlip: 'Tap the card to turn it over',
    notifications: 'Notifications',
    signOut: 'Sign out',
    punchOutReasonTitle: 'Punch Out Reason',
    punchOutReasonSubtitle: 'You are punching out from',
    punchOutReasonLabel: 'Reason for leaving / punching out *',
    punchOutReasonPlaceholder: 'e.g. End of shift, Client visit, Field support, Personal work...',
    confirmPunchOut: 'Confirm Punch Out',
    cancel: 'Cancel',
  },
  ur: {
    goodMorning: 'صبح بخیر',
    goodAfternoon: 'سہ پہر بخیر',
    goodEvening: 'شام بخیر',
    tabs: {
      today: 'آج',
      tasks: 'ٹو ڈو',
      leave: 'رخصت',
      days: 'حاضری',
      menu: 'مینو',
      pay: 'تنخواہ',
      loans: 'قرضہ',
      claims: 'کلیمز',
      idcard: 'آئی ڈی کارڈ',
    },
    moreServices: 'سروسز اور ریکارڈز',
    preferencesAndSecurity: 'ترتیبات اور اکاؤنٹ',
    backToMenu: 'مینو',
    punchesToday: 'آج کے پنچ',
    shift: 'شفٹ',
    worked: 'کام کیا',
    notPunchedYet: 'ابھی پنچ ان نہیں ہوا',
    atWorkSince: 'ڈیوٹی جاری از',
    checkedOutAt: 'پنچ آؤٹ بوقت',
    holdToPunchIn: 'پنچ ان کے لیے دبائے رکھیں',
    holdToPunchOut: 'پنچ آؤٹ کے لیے دبائے رکھیں',
    holdHint: 'بٹن بھرنے تک انگلی دبائے رکھیں',
    punchInInstead: 'پنچ ان کریں',
    punchOutInstead: 'پنچ آؤٹ کریں',
    saveOfflineToggle: 'آف لائن محفوظ کریں اور بعد میں سنک کریں',
    syncNow: 'آف لائن پنچ سنک کریں',
    refresh: 'تازہ کریں',
    acquiringGps: 'جی پی ایس لوکیشن چیک ہو رہی ہے...',
    gpsDenied: 'جی پی ایس دستیاب نہیں — بغیر جی پی ایس محفوظ ہوگا',
    outsideOffice: 'باہر',
    atOfficePrefix: 'مقام:',
    fromOffice: 'فاصلہ از',
    accuracy: 'درستگی',
    todaysLog: 'آج کا پنچ ریکارڈ',
    noPunchesToday: 'آج کوئی پنچ ریکارڈ نہیں ہوا۔',
    myTodosTitle: 'میری ٹو ڈو لسٹ',
    openTasks: 'باقی',
    dueToday: 'آج کے کام',
    overdue: 'زائد المیعاد',
    done: 'مکمل',
    all: 'تمام',
    quickAddPlaceholder: 'اپنے لیے نیا کام لکھیں...',
    addTask: 'شامل کریں',
    newTaskBtn: '+ نیا کام',
    searchTasksPlaceholder: 'کام تلاش کریں...',
    noTasksFound: 'اس فلٹر میں کوئی کام موجود نہیں۔ نیا کام شامل کریں۔',
    assignedByHr: 'تفویض کردہ',
    personalTask: 'ذاتی کام',
    markDone: 'مکمل',
    snooze15: '15 منٹ مؤخر',
    notifyMe: 'نوٹیفکیشن یاددہانی',
    taskRemindersTitle: 'کاموں کی یاددہانیاں',
    hrUpdatesTitle: 'ایچ آر اور تنخواہ کی اطلاعات',
    viewAllTasks: 'ٹو ڈو کھولیں',
    present: 'حاضر',
    absent: 'غیر حاضر',
    halfDay: 'ہاف ڈے',
    leave: 'رخصت',
    late: 'تاخیر',
    latestPayslip: 'تازہ ترین پے سلپ',
    netSalary: 'خالص تنخواہ',
    paid: 'ادا شدہ',
    notPaidYet: 'ادائیگی باقی',
    earnings: 'آمدنی',
    deductions: 'کٹوتیاں',
    view: 'دیکھیں',
    pdf: 'پی ڈی ایف',
    allPayslips: 'تمام پے سلپس',
    balance: 'بقیہ رخصت',
    applyForLeave: '+ رخصت کی درخواست دیں',
    myApplications: 'میری درخواستیں',
    withdraw: 'واپس لیں',
    waiting: 'زیر غور',
    toBePaid: 'ادائیگی باقی',
    paidThisYear: 'اس سال ادا شدہ',
    newClaim: '+ نیا کلیم درج کریں',
    myClaims: 'میرے کلیمز',
    requestLoan: '+ ایڈوانس / قرض کی درخواست',
    savePicture: 'تصویر محفوظ کریں',
    takePhoto: 'تصویر کھینچیں',
    tapToFlip: 'کارڈ پلٹنے کے لیے ٹیپ کریں',
    notifications: 'اطلاعات',
    signOut: 'سائن آؤٹ',
    punchOutReasonTitle: 'پنچ آؤٹ کی وجہ',
    punchOutReasonSubtitle: 'آپ پنچ آؤٹ کر رہے ہیں از',
    punchOutReasonLabel: 'پنچ آؤٹ / دفتر چھوڑنے کی وجہ *',
    punchOutReasonPlaceholder: 'مثلاً شفٹ مکمل، کلائنٹ وزٹ، فیلڈ سپورٹ، ذاتی کام...',
    confirmPunchOut: 'پنچ آؤٹ تصدیق کریں',
    cancel: 'منسوخ کریں',
  },
} as const;

function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (v: number) => (v * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function formatPkrNumber(val: number): string {
  return new Intl.NumberFormat('en-PK', { maximumFractionDigits: 0 }).format(Math.round(val || 0));
}

function formatShortDate(iso: string): string {
  if (!iso) return '—';
  const d = new Date(`${iso.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

function formatPeriodLabel(period: string): string {
  const [y, m] = period.split('-').map(Number);
  if (!y || !m) return period;
  const d = new Date(y, m - 1, 1);
  return d.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}

function daysBetweenInclusive(start: string, end: string): number {
  const s = new Date(`${start}T00:00:00`);
  const e = new Date(`${end}T00:00:00`);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime()) || e < s) return 1;
  return Math.round((e.getTime() - s.getTime()) / (1000 * 60 * 60 * 24)) + 1;
}

function monthsOfServiceFromJoin(joinDate?: string): number {
  if (!joinDate) return 24;
  const j = new Date(`${joinDate}T00:00:00`);
  if (Number.isNaN(j.getTime())) return 24;
  const now = new Date();
  return Math.max(0, (now.getFullYear() - j.getFullYear()) * 12 + (now.getMonth() - j.getMonth()));
}

function timeToMinutes(hhmm?: string): number | null {
  if (!hhmm || !hhmm.includes(':')) return null;
  const [h, m] = hhmm.split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return null;
  return h * 60 + m;
}

async function compressImageFileToDataUrl(
  file: File,
  maxSizePx: number,
  targetMaxChars: number
): Promise<string> {
  const imgDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Invalid image file'));
    el.src = imgDataUrl;
  });

  let width = img.width;
  let height = img.height;
  if (width > maxSizePx || height > maxSizePx) {
    if (width >= height) {
      height = Math.round((height * maxSizePx) / width);
      width = maxSizePx;
    } else {
      width = Math.round((width * maxSizePx) / height);
      height = maxSizePx;
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, width);
  canvas.height = Math.max(1, height);
  const ctx = canvas.getContext('2d');
  if (!ctx) return imgDataUrl.slice(0, targetMaxChars);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

  let quality = 0.78;
  let output = canvas.toDataURL('image/jpeg', quality);
  while (output.length > targetMaxChars && quality > 0.25) {
    quality -= 0.12;
    output = canvas.toDataURL('image/jpeg', quality);
  }
  return output;
}

function buildBarcodePattern(code: string): number[] {
  const clean = (code || 'EMP000').toUpperCase();
  const widths: number[] = [];
  for (let i = 0; i < clean.length; i++) {
    const c = clean.charCodeAt(i);
    widths.push(1 + (c % 3), 1 + ((c >> 2) % 2), 1 + ((c >> 4) % 3), 1 + ((c >> 5) % 2));
  }
  return widths;
}

export const EmployeeMobileApp: React.FC<EmployeeMobileAppProps> = ({
  uid,
  employee,
  mobileConfig,
  companyProfile,
  attendance,
  payrolls,
  loans,
  leaveTypes,
  leaveAssignments,
  employeeLeaves,
  claims,
  todos = [],
  activeUsername,
  onSignOut,
  isAdminPreview = false,
  allEmployees = [],
  onSwitchPreviewEmployee,
  onExitMobilePreview,
}) => {
  const isOnline = useOnlineStatus();
  const baseCfg = mobileConfig || {
    id: 'default',
    ...DEFAULT_HR_MOBILE_CONFIG,
    updatedByUid: uid,
    updatedByName: 'Admin',
    ownerUid: uid,
  };
  const cfg = {
    ...baseCfg,
    companyName: companyProfile?.companyName || baseCfg.companyName,
  };
  const companyLogoUrl = companyProfile?.logoDataUrl || DEFAULT_COMPANY_LOGO_URL;

  const validMobileTabs: MobileTab[] = ['today', 'tasks', 'leave', 'days', 'menu', 'pay', 'loans', 'claims', 'idcard'];
  const tabStorageKey = `powercrm_mobile_tab_${employee.id}`;
  const [tab, setTab] = useState<MobileTab>(() => {
    if (typeof window === 'undefined') return 'today';
    try {
      const saved = window.localStorage.getItem(tabStorageKey) as MobileTab | null;
      return saved && validMobileTabs.includes(saved) ? saved : 'today';
    } catch {
      return 'today';
    }
  });
  const [lang, setLang] = useState<MobileLang>(() => {
    if (typeof window === 'undefined') return 'en';
    try {
      return window.localStorage.getItem('powercrm_mobile_lang') === 'ur' ? 'ur' : 'en';
    } catch {
      return 'en';
    }
  });
  const t = LABELS[lang];

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const saved = window.localStorage.getItem(tabStorageKey) as MobileTab | null;
      setTab(saved && validMobileTabs.includes(saved) ? saved : 'today');
    } catch {
      setTab('today');
    }
  }, [tabStorageKey]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(tabStorageKey, tab);
    } catch {
      // Ignore storage quota errors
    }
  }, [tabStorageKey, tab]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem('powercrm_mobile_lang', lang);
    } catch {
      // Ignore storage quota errors
    }
  }, [lang]);

  // Optional 4-6 digit PIN lock gate (when HR configured mobilePin on employee profile)
  const pinStorageKey = `axiom_mobile_pin_unlocked_${employee.id}`;
  const [pinUnlocked, setPinUnlocked] = useState<boolean>(() => {
    if (!employee.mobilePin) return true;
    return typeof window !== 'undefined' && window.sessionStorage.getItem(pinStorageKey) === employee.mobilePin;
  });
  const [pinEntry, setPinEntry] = useState('');
  const [pinError, setPinError] = useState('');

  useEffect(() => {
    if (!employee.mobilePin) {
      setPinUnlocked(true);
    } else {
      const ok = typeof window !== 'undefined' && window.sessionStorage.getItem(pinStorageKey) === employee.mobilePin;
      setPinUnlocked(ok);
      setPinEntry('');
      setPinError('');
    }
  }, [employee.id, employee.mobilePin, pinStorageKey]);

  // Live clock
  const [now, setNow] = useState<Date>(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // Offline queue state
  const offlineKey = `axiom_mobile_offline_punches_${employee.id}`;
  const [offlineQueue, setOfflineQueue] = useState<OfflinePunchItem[]>(() => {
    if (typeof window === 'undefined') return [];
    try {
      const raw = window.localStorage.getItem(offlineKey);
      return raw ? (JSON.parse(raw) as OfflinePunchItem[]) : [];
    } catch {
      return [];
    }
  });
  const [logOfflineMode, setLogOfflineMode] = useState(false);
  const [syncingOffline, setSyncingOffline] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const raw = window.localStorage.getItem(offlineKey);
      setOfflineQueue(raw ? (JSON.parse(raw) as OfflinePunchItem[]) : []);
    } catch {
      setOfflineQueue([]);
    }
  }, [offlineKey]);

  const persistOfflineQueue = useCallback(
    (next: OfflinePunchItem[]) => {
      setOfflineQueue(next);
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(offlineKey, JSON.stringify(next));
      }
    },
    [offlineKey]
  );

  // Toast feedback banner
  const [toast, setToast] = useState<string | null>(null);
  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 3800);
  }, []);

  // GPS tracking (refines coarse initial network readings to precise GPS via watchPosition)
  const [gps, setGps] = useState<GpsState>({
    status: 'acquiring',
    inGeofence: false,
  });
  const [showGpsDetails, setShowGpsDetails] = useState(false);
  const gpsWatchCleanupRef = useRef<(() => void) | null>(null);
  const officeCoordsRef = useRef({
    lat: cfg.officeLat,
    lng: cfg.officeLng,
    radius: cfg.geofenceRadiusMeters || 150,
  });
  officeCoordsRef.current = {
    lat: cfg.officeLat,
    lng: cfg.officeLng,
    radius: cfg.geofenceRadiusMeters || 150,
  };

  const applyPosition = useCallback((pos: GeolocationPosition) => {
    const lat = pos.coords.latitude;
    const lng = pos.coords.longitude;
    const acc = Math.round(pos.coords.accuracy || 0);
    const target = officeCoordsRef.current;
    const dist = Math.round(haversineMeters(lat, lng, target.lat, target.lng));
    const inZone = dist <= target.radius;
    setGps((prev) => {
      if (
        prev.status === 'ready' &&
        typeof prev.accuracyMeters === 'number' &&
        acc > prev.accuracyMeters * 1.5 &&
        acc > 100
      ) {
        return prev;
      }
      return {
        status: 'ready',
        lat,
        lng,
        accuracyMeters: acc,
        distanceMeters: dist,
        inGeofence: inZone,
      };
    });
    return acc;
  }, []);

  const refreshGps = useCallback(() => {
    gpsWatchCleanupRef.current?.();
    gpsWatchCleanupRef.current = null;

    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGps({
        status: 'error',
        inGeofence: false,
        errorMsg: t.gpsDenied,
      });
      return;
    }

    setGps((prev) => ({
      ...prev,
      status: prev.status === 'ready' ? 'ready' : 'acquiring',
      errorMsg: undefined,
    }));

    let watchId: number | null = null;
    let stopTimer: number | null = null;
    const stopWatch = () => {
      if (watchId !== null) {
        navigator.geolocation.clearWatch(watchId);
        watchId = null;
      }
      if (stopTimer !== null) {
        window.clearTimeout(stopTimer);
        stopTimer = null;
      }
    };
    gpsWatchCleanupRef.current = stopWatch;

    watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const acc = applyPosition(pos);
        if (acc <= 35) {
          stopWatch();
        }
      },
      (err) => {
        setGps((prev) =>
          prev.status === 'ready'
            ? prev
            : {
                status: 'error',
                inGeofence: false,
                errorMsg: err.message || t.gpsDenied,
              }
        );
        stopWatch();
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 }
    );

    stopTimer = window.setTimeout(stopWatch, 6500);
  }, [applyPosition, t.gpsDenied]);

  useEffect(() => {
    refreshGps();
    return () => {
      gpsWatchCleanupRef.current?.();
    };
  }, [refreshGps]);

  // Recalculate distance immediately whenever live Office Geofence settings update
  useEffect(() => {
    setGps((prev) => {
      if (prev.status !== 'ready' || typeof prev.lat !== 'number' || typeof prev.lng !== 'number') {
        return prev;
      }
      const dist = Math.round(haversineMeters(prev.lat, prev.lng, cfg.officeLat, cfg.officeLng));
      return {
        ...prev,
        distanceMeters: dist,
        inGeofence: dist <= (cfg.geofenceRadiusMeters || 150),
      };
    });
  }, [cfg.officeLat, cfg.officeLng, cfg.geofenceRadiusMeters]);

  const todayStr = todayIso();

  const myAttendance = useMemo(
    () =>
      attendance
        .filter((a) => a.employeeId === employee.id)
        .sort((a, b) => b.date.localeCompare(a.date)),
    [attendance, employee.id]
  );

  const todaySyncedLog = useMemo(
    () => myAttendance.find((a) => a.date === todayStr) || null,
    [myAttendance, todayStr]
  );

  // Sync queued offline punches when online
  const syncOfflineQueue = useCallback(async () => {
    if (!isOnline || syncingOffline || offlineQueue.length === 0) return;
    setSyncingOffline(true);
    try {
      let currentTodayLog = todaySyncedLog;
      const remaining: OfflinePunchItem[] = [];
      for (let i = 0; i < offlineQueue.length; i++) {
        const item = offlineQueue[i];
        try {
          const savedId = await submitMobilePunch(uid, {
            action: item.action,
            employee,
            date: item.date,
            timeHHMM: item.timeHHMM,
            timeIso: item.timeIso,
            lat: item.lat,
            lng: item.lng,
            distanceMeters: item.distanceMeters,
            accuracyMeters: item.accuracyMeters,
            locationStatus: item.locationStatus,
            locationLabel: item.locationLabel,
            punchOutReason: item.punchOutReason,
            offlineLogged: true,
            existingTodayLog: item.date === todayStr ? currentTodayLog : undefined,
            shiftStart: employee.shiftStart || cfg.defaultShiftStart,
          });
          if (item.action === 'in' && item.date === todayStr && !currentTodayLog) {
            currentTodayLog = {
              id: savedId,
              employeeId: employee.id,
              employeeName: employee.fullName,
              date: item.date,
              checkIn: item.timeHHMM,
              punchInTimeIso: item.timeIso,
              biometricTerminal: 'Mobile GPS App',
              verificationMethod: 'Mobile GPS',
              hoursWorked: 0,
              overtimeHours: 0,
              status: 'Present',
              ownerUid: uid,
            };
          }
        } catch {
          remaining.push(item);
        }
      }
      persistOfflineQueue(remaining);
      if (remaining.length === 0) {
        showToast('All offline punches synced to HR & Payroll.');
      }
    } finally {
      setSyncingOffline(false);
    }
  }, [
    isOnline,
    syncingOffline,
    offlineQueue,
    todaySyncedLog,
    uid,
    employee,
    todayStr,
    cfg.defaultShiftStart,
    persistOfflineQueue,
    showToast,
  ]);

  useEffect(() => {
    if (isOnline && offlineQueue.length > 0) {
      syncOfflineQueue();
    }
  }, [isOnline, offlineQueue.length, syncOfflineQueue]);

  // Combined today's punch events (synced + offline queue)
  const todayPunchEvents = useMemo(() => {
    const events: Array<{
      id: string;
      action: 'in' | 'out';
      timeHHMM: string;
      iso: string;
      locationLabel: string;
      locationStatus: 'At Office' | 'Outside' | 'No GPS';
      reason?: string;
      offline: boolean;
    }> = [];

    if (todaySyncedLog?.checkIn) {
      events.push({
        id: `${todaySyncedLog.id}_in`,
        action: 'in',
        timeHHMM: todaySyncedLog.checkIn,
        iso: todaySyncedLog.punchInTimeIso || `${todayStr}T${todaySyncedLog.checkIn}:00`,
        locationLabel:
          todaySyncedLog.punchInLocationStatus === 'Outside'
            ? t.outsideOffice
            : todaySyncedLog.locationLabel || cfg.officeName,
        locationStatus: todaySyncedLog.punchInLocationStatus || 'At Office',
        offline: Boolean(todaySyncedLog.offlineLogged),
      });
    }
    if (todaySyncedLog?.checkOut) {
      events.push({
        id: `${todaySyncedLog.id}_out`,
        action: 'out',
        timeHHMM: todaySyncedLog.checkOut,
        iso: todaySyncedLog.punchOutTimeIso || `${todayStr}T${todaySyncedLog.checkOut}:00`,
        locationLabel:
          todaySyncedLog.punchOutLocationStatus === 'Outside'
            ? t.outsideOffice
            : todaySyncedLog.locationLabel || cfg.officeName,
        locationStatus: todaySyncedLog.punchOutLocationStatus || 'At Office',
        reason: todaySyncedLog.punchOutReason,
        offline: Boolean(todaySyncedLog.offlineLogged),
      });
    }
    for (const q of offlineQueue) {
      if (q.date === todayStr) {
        events.push({
          id: q.localId,
          action: q.action,
          timeHHMM: q.timeHHMM,
          iso: q.timeIso,
          locationLabel: q.locationStatus === 'Outside' ? t.outsideOffice : q.locationLabel,
          locationStatus: q.locationStatus,
          reason: q.punchOutReason,
          offline: true,
        });
      }
    }
    return events.sort((a, b) => b.iso.localeCompare(a.iso));
  }, [todaySyncedLog, offlineQueue, todayStr, cfg.officeName, t.outsideOffice]);

  const latestTodayEvent = todayPunchEvents[0] || null;
  const isCurrentlyPunchedIn = latestTodayEvent?.action === 'in';
  const latestInEvent = todayPunchEvents.find((e) => e.action === 'in') || null;

  // Worked duration today
  const workedSummary = useMemo(() => {
    if (!latestInEvent) return { text: t.notPunchedYet, progressPct: 0, active: false };
    const startMs = new Date(latestInEvent.iso).getTime();
    const endEvent = todayPunchEvents.find((e) => e.action === 'out');
    const endMs = !isCurrentlyPunchedIn && endEvent ? new Date(endEvent.iso).getTime() : now.getTime();
    const diffMins = Math.max(0, Math.floor((endMs - startMs) / 60000));
    const h = Math.floor(diffMins / 60);
    const m = String(diffMins % 60).padStart(2, '0');
    const pct = Math.min(100, Math.round((diffMins / (8 * 60)) * 100));
    return {
      text: `${h}:${m} ${t.worked}`,
      progressPct: Math.max(4, pct),
      active: true,
    };
  }, [latestInEvent, todayPunchEvents, isCurrentlyPunchedIn, now, t.notPunchedYet, t.worked]);

  // Execute punch in / out (+ Punch Out reason prompt when leaving Head office)
  const [submittingPunch, setSubmittingPunch] = useState(false);
  const [punchOutReasonModalOpen, setPunchOutReasonModalOpen] = useState(false);
  const [punchOutReasonText, setPunchOutReasonText] = useState('');
  const [punchOutReasonError, setPunchOutReasonError] = useState('');

  const executePunch = useCallback(
    async (action: 'in' | 'out', punchOutReason?: string) => {
      if (submittingPunch) return;
      setSubmittingPunch(true);
      try {
        const ts = new Date();
        const hhmm = `${String(ts.getHours()).padStart(2, '0')}:${String(ts.getMinutes()).padStart(2, '0')}`;
        const iso = ts.toISOString();
        const locStatus: 'At Office' | 'Outside' | 'No GPS' =
          gps.status === 'ready' ? (gps.inGeofence ? 'At Office' : 'Outside') : 'No GPS';
        const locLabel = employee.assignedLocationName || cfg.officeName;
        const cleanReason = punchOutReason?.trim().slice(0, 240) || '';

        const saveOfflineNow = (!isOnline || logOfflineMode) && cfg.allowOfflinePunch !== false;
        if (saveOfflineNow) {
          const item: OfflinePunchItem = {
            localId: `off_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            action,
            date: todayStr,
            timeHHMM: hhmm,
            timeIso: iso,
            lat: gps.lat,
            lng: gps.lng,
            distanceMeters: gps.distanceMeters,
            accuracyMeters: gps.accuracyMeters,
            locationStatus: locStatus,
            locationLabel: locLabel,
            ...(action === 'out' && cleanReason ? { punchOutReason: cleanReason } : {}),
          };
          persistOfflineQueue([...offlineQueue, item]);
          showToast(
            `${action === 'in' ? 'Punch In' : 'Punch Out'} saved offline at ${hhmm}. Will sync automatically when online.`
          );
          return;
        }

        if (!isOnline && cfg.allowOfflinePunch === false) {
          showToast('Offline punch is disabled by HR Policy. Connect to internet first.');
          return;
        }

        await submitMobilePunch(uid, {
          action,
          employee,
          date: todayStr,
          timeHHMM: hhmm,
          timeIso: iso,
          lat: gps.lat,
          lng: gps.lng,
          distanceMeters: gps.distanceMeters,
          accuracyMeters: gps.accuracyMeters,
          locationStatus: locStatus,
          locationLabel: locLabel,
          ...(action === 'out' && cleanReason ? { punchOutReason: cleanReason } : {}),
          offlineLogged: false,
          existingTodayLog: todaySyncedLog,
          shiftStart: employee.shiftStart || cfg.defaultShiftStart,
        });
        showToast(
          `${action === 'in' ? 'Punched In' : 'Punched Out'} at ${hhmm} (${
            locStatus === 'At Office' ? cfg.officeName : locStatus
          }${action === 'out' && cleanReason ? ` · ${cleanReason}` : ''}).`
        );
      } finally {
        setSubmittingPunch(false);
      }
    },
    [
      submittingPunch,
      gps,
      employee,
      cfg.officeName,
      cfg.allowOfflinePunch,
      cfg.defaultShiftStart,
      isOnline,
      logOfflineMode,
      todayStr,
      offlineQueue,
      persistOfflineQueue,
      showToast,
      uid,
      todaySyncedLog,
    ]
  );

  const triggerPunch = useCallback(
    (action: 'in' | 'out') => {
      if (submittingPunch) return;
      // When punching out from Head office (inside office geofence), require a reason first
      if (action === 'out' && gps.status === 'ready' && gps.inGeofence) {
        setPunchOutReasonText('');
        setPunchOutReasonError('');
        setPunchOutReasonModalOpen(true);
        return;
      }
      executePunch(action);
    },
    [submittingPunch, gps.status, gps.inGeofence, executePunch]
  );

  const handleConfirmHeadOfficePunchOut = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = punchOutReasonText.trim();
    if (clean.length < 2) {
      setPunchOutReasonError('Please select or enter a reason for punching out.');
      return;
    }
    setPunchOutReasonModalOpen(false);
    await executePunch('out', clean);
    setPunchOutReasonText('');
    setPunchOutReasonError('');
  };

  // Hold-to-punch interactive gesture (600ms hold)
  const [holdProgress, setHoldProgress] = useState(0);
  const holdTimerRef = useRef<number | null>(null);
  const holdStartRef = useRef<number>(0);

  const stopHold = useCallback(() => {
    if (holdTimerRef.current) {
      window.clearInterval(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    setHoldProgress(0);
  }, []);

  const startHold = useCallback(
    (targetAction: 'in' | 'out') => {
      if (submittingPunch) return;
      stopHold();
      holdStartRef.current = Date.now();
      const durationMs = 600;
      holdTimerRef.current = window.setInterval(() => {
        const elapsed = Date.now() - holdStartRef.current;
        const pct = Math.min(100, Math.round((elapsed / durationMs) * 100));
        setHoldProgress(pct);
        if (elapsed >= durationMs) {
          stopHold();
          triggerPunch(targetAction);
        }
      }, 25);
    },
    [submittingPunch, stopHold, triggerPunch]
  );

  // Days tab state
  const [calMonth, setCalMonth] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  const [selectedDayIso, setSelectedDayIso] = useState<string>(todayStr);

  const monthKey = `${calMonth.getFullYear()}-${String(calMonth.getMonth() + 1).padStart(2, '0')}`;
  const shiftStartStr = employee.shiftStart || cfg.defaultShiftStart || '09:00';
  const shiftEndStr = employee.shiftEnd || cfg.defaultShiftEnd || '18:00';

  const myLeaves = useMemo(
    () =>
      employeeLeaves
        .filter((l) => l.employeeId === employee.id)
        .sort((a, b) => b.startDate.localeCompare(a.startDate)),
    [employeeLeaves, employee.id]
  );

  const calendarDays = useMemo(() => {
    const year = calMonth.getFullYear();
    const month = calMonth.getMonth();
    const firstDay = new Date(year, month, 1);
    const totalDays = new Date(year, month + 1, 0).getDate();
    // Monday-start offset (Mon=0..Sun=6)
    const startOffset = (firstDay.getDay() + 6) % 7;

    const cells: Array<{
      dateIso: string | null;
      dayNum: number | null;
      status: 'present' | 'absent' | 'half' | 'leave' | 'future' | 'weekend' | 'empty';
      log?: AttendanceLog;
    }> = [];

    for (let i = 0; i < startOffset; i++) {
      cells.push({ dateIso: null, dayNum: null, status: 'empty' });
    }

    for (let d = 1; d <= totalDays; d++) {
      const iso = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const dow = new Date(year, month, d).getDay(); // 0 Sun, 6 Sat
      const log = myAttendance.find((a) => a.date === iso);
      const approvedLeave = myLeaves.find(
        (lv) => lv.status === 'Approved' && lv.startDate <= iso && lv.endDate >= iso
      );

      let status: 'present' | 'absent' | 'half' | 'leave' | 'future' | 'weekend' = 'future';
      if (approvedLeave || log?.status === 'On Leave') {
        status = 'leave';
      } else if (log) {
        if (log.status === 'Absent') status = 'absent';
        else if (log.status === 'Half-Day') status = 'half';
        else status = 'present';
      } else if (iso > todayStr) {
        status = 'future';
      } else if (dow === 0 || dow === 6) {
        status = 'weekend';
      } else if (iso < todayStr) {
        status = 'absent';
      } else {
        status = 'future';
      }

      cells.push({ dateIso: iso, dayNum: d, status, log });
    }
    return cells;
  }, [calMonth, myAttendance, myLeaves, todayStr]);

  const monthStats = useMemo(() => {
    let present = 0;
    let absent = 0;
    let late = 0;
    let leave = 0;
    for (const c of calendarDays) {
      if (!c.dateIso) continue;
      if (c.status === 'present' || c.status === 'half') present++;
      if (c.status === 'absent') absent++;
      if (c.status === 'leave') leave++;
      if (c.log) {
        const shiftM = timeToMinutes(shiftStartStr);
        const inM = timeToMinutes(c.log.checkIn);
        if (c.log.status === 'Late' || (shiftM !== null && inM !== null && inM > shiftM + 15)) {
          late++;
        }
      }
    }
    return { present, absent, late, leave };
  }, [calendarDays, shiftStartStr]);

  const monthLogs = useMemo(
    () =>
      myAttendance
        .filter((a) => a.date.startsWith(monthKey))
        .sort((a, b) => b.date.localeCompare(a.date)),
    [myAttendance, monthKey]
  );

  // Pay tab state
  const myPayrolls = useMemo(
    () =>
      payrolls
        .filter((p) => p.employeeId === employee.id)
        .sort((a, b) => b.period.localeCompare(a.period)),
    [payrolls, employee.id]
  );
  const latestPayslip = myPayrolls[0] || null;
  const [viewingSlip, setViewingSlip] = useState<PayrollRun | null>(null);

  const downloadPayslipPdf = useCallback(
    async (slip: PayrollRun) => {
      const docPdf = new jsPDF({ unit: 'pt', format: 'a4' });
      const earnings = slip.baseSalary + slip.overtimePay;
      const deductions = slip.absenceDeduction + slip.loanDeduction;

      docPdf.setFillColor(49, 46, 129);
      docPdf.rect(0, 0, 595, 96, 'F');

      let headerTextX = 40;
      if (companyLogoUrl) {
        try {
          const loaded = await new Promise<{ dataUrl: string; w: number; h: number }>((resolve, reject) => {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = () => {
              const natW = img.naturalWidth || 200;
              const natH = img.naturalHeight || 60;
              const canvas = document.createElement('canvas');
              canvas.width = natW * 2;
              canvas.height = natH * 2;
              const ctx = canvas.getContext('2d');
              if (!ctx) return reject(new Error('No ctx'));
              ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
              resolve({ dataUrl: canvas.toDataURL('image/png'), w: natW, h: natH });
            };
            img.onerror = reject;
            img.src = companyLogoUrl;
          });
          const boxH = 42;
          const drawH = 34;
          const drawW = Math.min(130, (loaded.w / loaded.h) * drawH);
          docPdf.setFillColor(255, 255, 255);
          docPdf.roundedRect(36, 26, drawW + 12, boxH, 6, 6, 'F');
          docPdf.addImage(loaded.dataUrl, 'PNG', 42, 30, drawW, drawH);
          headerTextX = 36 + drawW + 24;
        } catch {
          // Fallback to text-only header
        }
      }

      docPdf.setTextColor(255, 255, 255);
      docPdf.setFontSize(18);
      docPdf.text(cfg.companyName || 'PowerSoft360-CRM', headerTextX, 44);
      docPdf.setFontSize(11);
      docPdf.text(`EMPLOYEE SALARY SLIP · ${formatPeriodLabel(slip.period).toUpperCase()}`, headerTextX, 66);

      docPdf.setTextColor(15, 23, 42);
      docPdf.setFontSize(11);
      docPdf.text(`Employee: ${employee.fullName} (${employee.empCode})`, 40, 130);
      docPdf.text(`Department / Role: ${employee.department} · ${employee.designation}`, 40, 150);
      docPdf.text(`Status: ${slip.status === 'Paid' ? 'Paid' : 'Not paid yet'}`, 40, 170);

      docPdf.setDrawColor(226, 232, 240);
      docPdf.line(40, 190, 555, 190);

      let y = 220;
      const rows: Array<[string, string]> = [
        ['Base Salary', `PKR ${formatPkrNumber(slip.baseSalary)}`],
        [`Overtime Pay (${slip.overtimeHours}h)`, `PKR ${formatPkrNumber(slip.overtimePay)}`],
        ['Total Gross Earnings', `PKR ${formatPkrNumber(earnings)}`],
        ['Absence Deduction', `- PKR ${formatPkrNumber(slip.absenceDeduction)}`],
        ['Loan / Advance Recovery', `- PKR ${formatPkrNumber(slip.loanDeduction)}`],
        ['Total Deductions', `- PKR ${formatPkrNumber(deductions)}`],
      ];

      rows.forEach(([label, val], idx) => {
        if (idx === 2 || idx === 5) docPdf.setFont('helvetica', 'bold');
        else docPdf.setFont('helvetica', 'normal');
        docPdf.text(label, 40, y);
        docPdf.text(val, 555, y, { align: 'right' });
        y += 24;
      });

      docPdf.line(40, y + 6, 555, y + 6);
      docPdf.setFont('helvetica', 'bold');
      docPdf.setFontSize(14);
      docPdf.text('NET PAYABLE SALARY', 40, y + 36);
      docPdf.text(`PKR ${formatPkrNumber(slip.netPay)}`, 555, y + 36, { align: 'right' });

      docPdf.save(`Payslip_${employee.empCode}_${slip.period}.pdf`);
      showToast(`Downloaded Payslip_${employee.empCode}_${slip.period}.pdf`);
    },
    [cfg.companyName, companyLogoUrl, employee.fullName, employee.empCode, employee.department, employee.designation, showToast]
  );

  // Leave tab state & balances
  const currentYear = new Date().getFullYear();
  const activeLeaveTypes = useMemo(() => leaveTypes.filter((lt) => lt.status === 'Active'), [leaveTypes]);
  const myAssignments = useMemo(
    () =>
      leaveAssignments.filter(
        (a) => a.employeeId === employee.id && a.year === currentYear && a.status === 'Active'
      ),
    [leaveAssignments, employee.id, currentYear]
  );

  const leaveBalanceCards = useMemo(() => {
    const baseList =
      myAssignments.length > 0
        ? myAssignments.map((a) => ({
            leaveTypeId: a.leaveTypeId,
            code: a.leaveCode,
            name: a.leaveName,
            total: a.allocatedDays + a.carryForwardDays,
            isUnlimited: a.isUnlimited,
          }))
        : activeLeaveTypes.map((lt) => ({
            leaveTypeId: lt.id,
            code: lt.code,
            name: lt.name,
            total: lt.daysPerYear,
            isUnlimited: lt.isUnlimited,
          }));

    return baseList.map((item, idx) => {
      const used = myLeaves
        .filter((l) => l.leaveTypeId === item.leaveTypeId && l.year === currentYear && l.status === 'Approved')
        .reduce((s, l) => s + (Number(l.daysCount) || 0), 0);
      const waiting = myLeaves
        .filter((l) => l.leaveTypeId === item.leaveTypeId && l.year === currentYear && l.status === 'Pending')
        .reduce((s, l) => s + (Number(l.daysCount) || 0), 0);
      const remaining = item.isUnlimited ? Math.max(0, used) : Math.max(0, item.total - used - waiting);
      const palette = ['#4F46E5', '#10B981', '#F59E0B', '#64748B'];
      return {
        ...item,
        used,
        waiting,
        remaining,
        color: palette[idx % palette.length],
      };
    });
  }, [myAssignments, activeLeaveTypes, myLeaves, currentYear]);

  const [leaveModalOpen, setLeaveModalOpen] = useState(false);
  const [leaveForm, setLeaveForm] = useState({
    leaveTypeId: '',
    startDate: todayStr,
    endDate: todayStr,
    isHalfDay: false,
    halfDaySession: 'First Half' as 'First Half' | 'Second Half',
    reason: '',
  });
  const [submittingLeave, setSubmittingLeave] = useState(false);

  const selectedLeaveTypeObj = useMemo(
    () => activeLeaveTypes.find((lt) => lt.id === leaveForm.leaveTypeId) || activeLeaveTypes[0] || null,
    [activeLeaveTypes, leaveForm.leaveTypeId]
  );

  const tenureMonths = monthsOfServiceFromJoin(employee.joinDate);
  const leaveTenureWarning = useMemo(() => {
    if (!selectedLeaveTypeObj || !selectedLeaveTypeObj.afterMonthsOfService) return null;
    if (tenureMonths < selectedLeaveTypeObj.afterMonthsOfService) {
      return `Pakistan labor policy note: ${selectedLeaveTypeObj.name} typically unlocks after ${selectedLeaveTypeObj.afterMonthsOfService} months of continuous service (current tenure: ${tenureMonths}m).`;
    }
    return null;
  }, [selectedLeaveTypeObj, tenureMonths]);

  const handleApplyLeave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedLeaveTypeObj || submittingLeave) return;
    setSubmittingLeave(true);
    try {
      const days =
        leaveForm.isHalfDay && selectedLeaveTypeObj.halfDayAllowed
          ? 0.5
          : daysBetweenInclusive(leaveForm.startDate, leaveForm.endDate);
      await recordEmployeeLeave(uid, {
        employee,
        leaveType: selectedLeaveTypeObj,
        startDate: leaveForm.startDate,
        endDate: leaveForm.isHalfDay ? leaveForm.startDate : leaveForm.endDate,
        isHalfDay: Boolean(leaveForm.isHalfDay && selectedLeaveTypeObj.halfDayAllowed),
        halfDaySession: leaveForm.halfDaySession,
        daysCount: days,
        reason: leaveForm.reason,
        status: 'Pending',
      });
      setLeaveModalOpen(false);
      setLeaveForm({
        leaveTypeId: activeLeaveTypes[0]?.id || '',
        startDate: todayStr,
        endDate: todayStr,
        isHalfDay: false,
        halfDaySession: 'First Half',
        reason: '',
      });
      showToast('Leave application sent for HR approval.');
    } finally {
      setSubmittingLeave(false);
    }
  };

  // Loans tab state
  const myLoans = useMemo(
    () =>
      loans
        .filter((l) => l.employeeId === employee.id)
        .sort((a, b) => b.issueDate.localeCompare(a.issueDate)),
    [loans, employee.id]
  );
  const activeLoanTotal = useMemo(
    () => myLoans.filter((l) => l.status === 'Active').reduce((s, l) => s + (l.remainingBalance || 0), 0),
    [myLoans]
  );
  const [loanModalOpen, setLoanModalOpen] = useState(false);
  const [loanReqForm, setLoanReqForm] = useState({
    loanType: 'Salary Advance' as EmployeeLoan['loanType'],
    principalAmount: '25000',
    monthlyInstallment: '12500',
    reason: '',
  });
  const [submittingLoan, setSubmittingLoan] = useState(false);

  const handleRequestLoan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingLoan) return;
    const principal = Number(loanReqForm.principalAmount) || 0;
    const installment = Number(loanReqForm.monthlyInstallment) || 0;
    if (principal <= 0 || installment <= 0) return;
    setSubmittingLoan(true);
    try {
      await requestEmployeeLoanFromMobile(uid, {
        employee,
        loanType: loanReqForm.loanType,
        principalAmount: principal,
        monthlyInstallment: installment,
        reason: loanReqForm.reason,
      });
      setLoanModalOpen(false);
      setLoanReqForm({
        loanType: 'Salary Advance',
        principalAmount: '25000',
        monthlyInstallment: '12500',
        reason: '',
      });
      showToast('Loan / Advance request submitted to HR.');
    } finally {
      setSubmittingLoan(false);
    }
  };

  // Claims tab state
  const myClaims = useMemo(
    () =>
      claims
        .filter((c) => c.employeeId === employee.id)
        .sort((a, b) => b.claimDate.localeCompare(a.claimDate)),
    [claims, employee.id]
  );
  const claimStats = useMemo(() => {
    const yr = String(currentYear);
    return {
      waiting: myClaims.filter((c) => c.status === 'Waiting').reduce((s, c) => s + c.totalAmount, 0),
      toBePaid: myClaims.filter((c) => c.status === 'Approved').reduce((s, c) => s + c.totalAmount, 0),
      paidYear: myClaims
        .filter((c) => c.status === 'Paid' && c.claimDate.startsWith(yr))
        .reduce((s, c) => s + c.totalAmount, 0),
    };
  }, [myClaims, currentYear]);

  const [claimModalOpen, setClaimModalOpen] = useState(false);
  const [viewingClaim, setViewingClaim] = useState<EmployeeClaim | null>(null);
  const [claimForm, setClaimForm] = useState<{
    title: string;
    claimDate: string;
    notes: string;
    receiptPhoto: string;
    lines: EmployeeClaimLine[];
  }>({
    title: '',
    claimDate: todayStr,
    notes: '',
    receiptPhoto: '',
    lines: [{ id: 'ln1', category: 'Travel', description: '', amount: 0 }],
  });
  const [submittingClaim, setSubmittingClaim] = useState(false);

  const handleReceiptPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await compressImageFileToDataUrl(file, 720, 42000);
      setClaimForm((f) => ({ ...f, receiptPhoto: dataUrl }));
    } catch {
      showToast('Unable to process receipt photo.');
    }
  };

  const handleCreateClaim = async (e: React.FormEvent) => {
    e.preventDefault();
    const validLines = claimForm.lines.filter((l) => Number(l.amount) > 0);
    if (!claimForm.title.trim() || validLines.length === 0 || submittingClaim) return;
    setSubmittingClaim(true);
    try {
      await submitEmployeeClaim(uid, {
        employee,
        title: claimForm.title,
        claimDate: claimForm.claimDate,
        lines: validLines.map((l) => ({
          id: l.id,
          category: l.category,
          description: l.description.trim() || l.category,
          amount: Number(l.amount) || 0,
        })),
        receiptPhoto: claimForm.receiptPhoto || undefined,
        notes: claimForm.notes,
        existingClaimsCount: claims.length,
      });
      setClaimModalOpen(false);
      setClaimForm({
        title: '',
        claimDate: todayStr,
        notes: '',
        receiptPhoto: '',
        lines: [{ id: 'ln1', category: 'Travel', description: '', amount: 0 }],
      });
      showToast('Expense claim submitted for approval.');
    } finally {
      setSubmittingClaim(false);
    }
  };

  // ID card tab state
  const [cardTheme, setCardTheme] = useState<IdCardTheme>('Horizon');
  const [cardFlipped, setCardFlipped] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);

  const handleTakePhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingPhoto(true);
    try {
      const dataUrl = await compressImageFileToDataUrl(file, 240, 32000);
      await updateEmployeeAvatarSelf(employee.id, dataUrl);
      showToast('Profile photo updated on your ID Card and HR record.');
    } catch {
      showToast('Could not upload photo. Please try a smaller image.');
    } finally {
      setUploadingPhoto(false);
      if (e.target) e.target.value = '';
    }
  };

  const saveIdCardPicture = useCallback(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 680;
    canvas.height = 1040;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Background card
    ctx.fillStyle = cardTheme === 'Slate' ? '#0F172A' : '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Header banner
    if (cardTheme === 'Horizon') {
      const grad = ctx.createLinearGradient(0, 0, 680, 300);
      grad.addColorStop(0, '#312E81');
      grad.addColorStop(0.55, '#4F46E5');
      grad.addColorStop(1, '#7C3AED');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 680, 290);
    } else if (cardTheme === 'Slate') {
      const grad = ctx.createLinearGradient(0, 0, 680, 290);
      grad.addColorStop(0, '#1E293B');
      grad.addColorStop(1, '#334155');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 680, 290);
    } else {
      ctx.fillStyle = '#F8FAFC';
      ctx.fillRect(0, 0, 680, 250);
    }

    const headerInk = cardTheme === 'Paper' ? '#0F172A' : '#FFFFFF';
    let textStartX = 48;
    if (companyLogoUrl) {
      try {
        const logoImg = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.crossOrigin = 'anonymous';
          el.onload = () => resolve(el);
          el.onerror = reject;
          el.src = companyLogoUrl;
        });
        const natW = logoImg.naturalWidth || 200;
        const natH = logoImg.naturalHeight || 60;
        const drawH = 52;
        const drawW = Math.min(180, (natW / natH) * drawH);
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(44, 42, drawW + 14, 62);
        ctx.drawImage(logoImg, 51, 47, drawW, drawH);
        textStartX = 44 + drawW + 26;
      } catch {
        // Fallback to text-only header
      }
    }
    ctx.fillStyle = headerInk;
    ctx.font = 'bold 28px Inter, system-ui, sans-serif';
    ctx.fillText(cfg.companyName || 'PowerSoft360-CRM', textStartX, 74);
    ctx.font = '600 16px Inter, system-ui, sans-serif';
    ctx.globalAlpha = 0.85;
    ctx.fillText('EMPLOYEE ID CARD', textStartX, 104);
    ctx.globalAlpha = 1;

    // Avatar circle
    const cx = 340;
    const cy = 290;
    const radius = 92;
    ctx.beginPath();
    ctx.arc(cx, cy, radius + 6, 0, Math.PI * 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();

    if (employee.avatarUrl) {
      try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.crossOrigin = 'anonymous';
          el.onload = () => resolve(el);
          el.onerror = reject;
          el.src = employee.avatarUrl || '';
        });
        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, radius, 0, Math.PI * 2);
        ctx.clip();
        ctx.drawImage(img, cx - radius, cy - radius, radius * 2, radius * 2);
        ctx.restore();
      } catch {
        ctx.fillStyle = '#EEF2FF';
        ctx.beginPath();
        ctx.arc(cx, cy, radius, 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      ctx.fillStyle = '#EEF2FF';
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fill();
      const initialsStr = employee.fullName
        .split(' ')
        .map((n) => n[0])
        .join('')
        .slice(0, 2)
        .toUpperCase();
      ctx.fillStyle = '#4F46E5';
      ctx.font = 'bold 56px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(initialsStr, cx, cy + 20);
    }

    const bodyInk = cardTheme === 'Slate' ? '#F8FAFC' : '#0F172A';
    const subInk = cardTheme === 'Slate' ? '#94A3B8' : '#64748B';
    ctx.textAlign = 'center';
    ctx.fillStyle = bodyInk;
    ctx.font = 'bold 40px Inter, system-ui, sans-serif';
    ctx.fillText(employee.fullName, 340, 455);

    ctx.fillStyle = cardTheme === 'Slate' ? '#818CF8' : '#4F46E5';
    ctx.font = '600 24px Inter, system-ui, sans-serif';
    ctx.fillText(employee.designation, 340, 495);

    ctx.fillStyle = subInk;
    ctx.font = '500 22px Inter, system-ui, sans-serif';
    ctx.fillText(employee.department, 340, 530);

    // 3 info tiles
    const tiles = [
      { label: 'ID', val: employee.empCode },
      { label: 'BLOOD', val: employee.bloodGroup || '—' },
      { label: 'JOINED', val: formatShortDate(employee.joinDate || '') },
    ];
    tiles.forEach((tile, idx) => {
      const tx = 48 + idx * 198;
      ctx.fillStyle = cardTheme === 'Slate' ? '#1E293B' : '#F1F5F9';
      ctx.fillRect(tx, 590, 186, 108);
      ctx.fillStyle = subInk;
      ctx.font = '600 16px Inter, system-ui, sans-serif';
      ctx.fillText(tile.label, tx + 93, 626);
      ctx.fillStyle = bodyInk;
      ctx.font = 'bold 24px Inter, system-ui, sans-serif';
      ctx.fillText(tile.val, tx + 93, 668);
    });

    // Barcode
    const bars = buildBarcodePattern(employee.empCode);
    let bx = 140;
    const totalUnits = bars.reduce((s, w) => s + w, 0);
    const scale = 400 / Math.max(1, totalUnits);
    bars.forEach((w, idx) => {
      if (idx % 2 === 0) {
        ctx.fillStyle = cardTheme === 'Slate' ? '#F8FAFC' : '#0F172A';
        ctx.fillRect(bx, 765, Math.max(2, w * scale), 120);
      }
      bx += w * scale;
    });
    ctx.fillStyle = subInk;
    ctx.font = '600 20px monospace';
    ctx.fillText(employee.empCode, 340, 920);

    const link = document.createElement('a');
    link.download = `${employee.empCode}-id-card.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
    showToast(`Saved ${employee.empCode}-id-card.png`);
  }, [cardTheme, cfg.companyName, companyLogoUrl, employee, showToast]);

  // Notifications, Live Reminders & Self To-Do State
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifPrefs, setNotifPrefs] = useState(() => loadNotificationPrefs());
  const [browserPushPerm, setBrowserPushPerm] = useState<NotificationPermission | 'unsupported'>(() =>
    getBrowserNotificationPermission()
  );
  const [liveTodoBanner, setLiveTodoBanner] = useState<TodoItem | null>(null);
  const announcedMobileTodosRef = useRef<Set<string>>(new Set());

  const [mobilePwdCur, setMobilePwdCur] = useState('');
  const [mobilePwdNew, setMobilePwdNew] = useState('');
  const [mobilePwdBusy, setMobilePwdBusy] = useState(false);
  const [mobilePwdMsg, setMobilePwdMsg] = useState<string | null>(null);

  const myTodos = useMemo(() => {
    const priorityRank: Record<TodoPriority, number> = {
      Urgent: 0,
      High: 1,
      Medium: 2,
      Low: 3,
    };
    return todos
      .filter(
        (item) =>
          item.assignedEmployeeId === employee.id ||
          (Boolean(employee.mobileUsername) && item.assignedToUsername === employee.mobileUsername)
      )
      .slice()
      .sort((a, b) => {
        if ((a.status === 'Completed') !== (b.status === 'Completed')) {
          return a.status === 'Completed' ? 1 : -1;
        }
        if (a.dueDate !== b.dueDate) return a.dueDate.localeCompare(b.dueDate);
        const ta = a.dueTime || '23:59';
        const tb = b.dueTime || '23:59';
        if (ta !== tb) return ta.localeCompare(tb);
        return priorityRank[a.priority] - priorityRank[b.priority];
      });
  }, [todos, employee.id, employee.mobileUsername]);

  const todoStats = useMemo(() => {
    const open = myTodos.filter((item) => item.status !== 'Completed');
    const overdueCount = open.filter((item) => item.dueDate < todayStr).length;
    const dueTodayCount = open.filter((item) => item.dueDate === todayStr).length;
    const doneCount = myTodos.length - open.length;
    return {
      totalCount: myTodos.length,
      openCount: open.length,
      overdueCount,
      dueTodayCount,
      doneCount,
    };
  }, [myTodos, todayStr]);

  const triggeredTodoAlerts = useMemo(
    () => computeTriggeredTodoAlerts(myTodos, now),
    [myTodos, now]
  );

  // Trigger mobile chime + push notification + live banner when a To-Do reminder becomes due
  useEffect(() => {
    if (!pinUnlocked) return;
    const freshAlert = triggeredTodoAlerts.find(
      (alert) =>
        !alert.alreadyAcknowledged &&
        !announcedMobileTodosRef.current.has(`${alert.todo.id}_${alert.triggerIso}`)
    );
    if (!freshAlert) return;

    const key = `${freshAlert.todo.id}_${freshAlert.triggerIso}`;
    announcedMobileTodosRef.current.add(key);
    setLiveTodoBanner(freshAlert.todo);

    if (notifPrefs.soundEnabled) {
      playAlertChime();
    }
    if (notifPrefs.browserPushEnabled) {
      dispatchBrowserNotification(
        `Task Reminder: ${freshAlert.todo.title}`,
        `Due ${freshAlert.todo.dueDate}${freshAlert.todo.dueTime ? ` at ${freshAlert.todo.dueTime}` : ''}`,
        key
      );
    }
    markTodoNotified(freshAlert.todo.id).catch(() => {});
  }, [triggeredTodoAlerts, pinUnlocked, notifPrefs.soundEnabled, notifPrefs.browserPushEnabled]);

  const notifications = useMemo(() => {
    const items: Array<{ id: string; title: string; detail: string; badge: string; kind: 'leave' | 'claim' | 'loan' | 'pay' }> = [];
    myLoans.slice(0, 4).forEach((ln) => {
      if (ln.status === 'Active' || ln.status === 'Settled' || ln.status === 'Rejected') {
        items.push({
          id: `nln_${ln.id}`,
          title: `Loan ${ln.status === 'Active' ? 'Approved' : ln.status}: ${ln.loanType}`,
          detail: `PKR ${formatPkrNumber(ln.principalAmount)} · Bal PKR ${formatPkrNumber(ln.remainingBalance)}`,
          badge: ln.status,
          kind: 'loan',
        });
      }
    });
    myLeaves.slice(0, 4).forEach((lv) => {
      if (lv.status === 'Approved' || lv.status === 'Rejected') {
        items.push({
          id: `nl_${lv.id}`,
          title: `Leave ${lv.status}: ${lv.leaveName}`,
          detail: `${formatShortDate(lv.startDate)} · ${lv.daysCount} day(s)`,
          badge: lv.status,
          kind: 'leave',
        });
      }
    });
    myClaims.slice(0, 4).forEach((cl) => {
      if (cl.status === 'Approved' || cl.status === 'Paid' || cl.status === 'Rejected') {
        items.push({
          id: `nc_${cl.id}`,
          title: `Claim ${cl.status}: ${cl.title}`,
          detail: `${cl.claimNumber} · PKR ${formatPkrNumber(cl.totalAmount)}`,
          badge: cl.status,
          kind: 'claim',
        });
      }
    });
    if (latestPayslip) {
      items.push({
        id: `np_${latestPayslip.id}`,
        title: `Payslip Ready: ${formatPeriodLabel(latestPayslip.period)}`,
        detail: `Net PKR ${formatPkrNumber(latestPayslip.netPay)} (${latestPayslip.status})`,
        badge: latestPayslip.status === 'Paid' ? 'Paid' : 'Ready',
        kind: 'pay',
      });
    }
    return items;
  }, [myLoans, myLeaves, myClaims, latestPayslip]);

  const totalAlertCount = triggeredTodoAlerts.length + notifications.length;

  // Self To-Do List UI State
  const [todoFilter, setTodoFilter] = useState<'open' | 'today' | 'overdue' | 'completed' | 'all'>('open');
  const [todoTypeFilter, setTodoTypeFilter] = useState<string>('ALL');
  const [todoSearch, setTodoSearch] = useState('');
  const [quickTodoTitle, setQuickTodoTitle] = useState('');
  const [savingTodo, setSavingTodo] = useState(false);
  const [confirmDeleteTodoId, setConfirmDeleteTodoId] = useState<string | null>(null);
  const [todoModalOpen, setTodoModalOpen] = useState(false);
  const [editingTodo, setEditingTodo] = useState<TodoItem | null>(null);
  const [todoForm, setTodoForm] = useState<{
    title: string;
    taskType: string;
    priority: TodoPriority;
    category: TodoCategory;
    dueDate: string;
    dueTime: string;
    notifyEnabled: boolean;
    notifyBeforeMinutes: number;
    notes: string;
  }>({
    title: '',
    taskType: 'No type',
    priority: 'Medium',
    category: 'General',
    dueDate: todayStr,
    dueTime: '15:00',
    notifyEnabled: true,
    notifyBeforeMinutes: 15,
    notes: '',
  });

  const availableTaskTypes = useMemo(() => {
    const base = [...DEFAULT_TODO_TASK_TYPES] as string[];
    myTodos.forEach((item) => {
      if (item.taskType && !base.includes(item.taskType)) {
        base.push(item.taskType);
      }
    });
    return base;
  }, [myTodos]);

  const filteredTodos = useMemo(() => {
    const q = todoSearch.trim().toLowerCase();
    return myTodos.filter((item) => {
      if (todoFilter === 'open' && item.status === 'Completed') return false;
      if (todoFilter === 'today' && (item.status === 'Completed' || item.dueDate !== todayStr)) return false;
      if (todoFilter === 'overdue' && (item.status === 'Completed' || item.dueDate >= todayStr)) return false;
      if (todoFilter === 'completed' && item.status !== 'Completed') return false;
      if (todoTypeFilter !== 'ALL' && (item.taskType || 'No type') !== todoTypeFilter) return false;
      if (q) {
        const hay = `${item.title} ${item.notes || ''} ${item.taskType || ''} ${item.category} ${item.linkedCustomerName || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [myTodos, todoFilter, todoTypeFilter, todoSearch, todayStr]);

  const handleQuickAddTodo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickTodoTitle.trim() || savingTodo) return;
    setSavingTodo(true);
    try {
      await saveTodoItem(uid, {
        title: quickTodoTitle.trim(),
        taskType: 'Reminder',
        priority: 'Medium',
        category: 'General',
        status: 'Pending',
        dueDate: todayStr,
        dueTime: '15:00',
        notifyEnabled: true,
        notifyBeforeMinutes: 15,
        assignedEmployeeId: employee.id,
        assignedEmployeeCode: employee.empCode,
        assignedToName: employee.fullName,
        assignedToUsername: employee.mobileUsername || activeUsername || '',
        createdByName: employee.fullName,
      });
      setQuickTodoTitle('');
      showToast('Task added to your To-Do list.');
    } finally {
      setSavingTodo(false);
    }
  };

  const openNewTodoModal = () => {
    setEditingTodo(null);
    setTodoForm({
      title: '',
      taskType: 'No type',
      priority: 'Medium',
      category: 'General',
      dueDate: todayStr,
      dueTime: '15:00',
      notifyEnabled: true,
      notifyBeforeMinutes: 15,
      notes: '',
    });
    setTodoModalOpen(true);
  };

  const openEditTodoModal = (item: TodoItem) => {
    setEditingTodo(item);
    setTodoForm({
      title: item.title,
      taskType: item.taskType || 'No type',
      priority: item.priority,
      category: item.category,
      dueDate: item.dueDate || todayStr,
      dueTime: item.dueTime || '15:00',
      notifyEnabled: item.notifyEnabled,
      notifyBeforeMinutes: item.notifyBeforeMinutes ?? 15,
      notes: item.notes || '',
    });
    setTodoModalOpen(true);
  };

  const handleSaveTodoModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!todoForm.title.trim() || savingTodo) return;
    setSavingTodo(true);
    try {
      await saveTodoItem(uid, {
        id: editingTodo?.id,
        title: todoForm.title.trim(),
        notes: todoForm.notes.trim() || undefined,
        taskType: todoForm.taskType || 'No type',
        priority: todoForm.priority,
        category: todoForm.category,
        status: editingTodo?.status || 'Pending',
        dueDate: todoForm.dueDate || todayStr,
        dueTime: todoForm.dueTime || undefined,
        notifyEnabled: todoForm.notifyEnabled,
        notifyBeforeMinutes: Number(todoForm.notifyBeforeMinutes) || 0,
        assignedEmployeeId: editingTodo?.assignedEmployeeId || employee.id,
        assignedEmployeeCode: editingTodo?.assignedEmployeeCode || employee.empCode,
        assignedToName: editingTodo?.assignedToName || employee.fullName,
        assignedToUsername: editingTodo?.assignedToUsername || employee.mobileUsername || activeUsername || '',
        linkedInvoiceId: editingTodo?.linkedInvoiceId,
        linkedInvoiceNumber: editingTodo?.linkedInvoiceNumber,
        linkedCustomerId: editingTodo?.linkedCustomerId,
        linkedCustomerName: editingTodo?.linkedCustomerName,
        linkedProjectId: editingTodo?.linkedProjectId,
        linkedProjectName: editingTodo?.linkedProjectName,
        createdByName: editingTodo?.createdByName || employee.fullName,
        resetNotificationTrigger: true,
      });
      setTodoModalOpen(false);
      showToast(editingTodo ? 'Task updated.' : 'New task created.');
    } finally {
      setSavingTodo(false);
    }
  };

  const handleToggleTodoReminder = async (item: TodoItem) => {
    await saveTodoItem(uid, {
      id: item.id,
      title: item.title,
      notes: item.notes,
      taskType: item.taskType || 'No type',
      priority: item.priority,
      category: item.category,
      status: item.status,
      dueDate: item.dueDate,
      dueTime: item.dueTime,
      notifyEnabled: !item.notifyEnabled,
      notifyBeforeMinutes: item.notifyBeforeMinutes ?? 15,
      assignedEmployeeId: item.assignedEmployeeId || employee.id,
      assignedEmployeeCode: item.assignedEmployeeCode || employee.empCode,
      assignedToName: item.assignedToName || employee.fullName,
      assignedToUsername: item.assignedToUsername || employee.mobileUsername || activeUsername || '',
      linkedInvoiceId: item.linkedInvoiceId,
      linkedInvoiceNumber: item.linkedInvoiceNumber,
      linkedCustomerId: item.linkedCustomerId,
      linkedCustomerName: item.linkedCustomerName,
      linkedProjectId: item.linkedProjectId,
      linkedProjectName: item.linkedProjectName,
      createdByName: item.createdByName || employee.fullName,
      resetNotificationTrigger: !item.notifyEnabled,
    });
    showToast(!item.notifyEnabled ? 'Task reminder enabled.' : 'Task reminder muted.');
  };

  const handleToggleTodoSoundPref = () => {
    const next = { ...notifPrefs, soundEnabled: !notifPrefs.soundEnabled };
    setNotifPrefs(next);
    saveNotificationPrefs(next);
  };

  const handleEnableMobilePush = async () => {
    const res = await requestBrowserNotificationPermission();
    setBrowserPushPerm(res);
    const next = { ...notifPrefs, browserPushEnabled: res === 'granted' };
    setNotifPrefs(next);
    saveNotificationPrefs(next);
    if (res === 'granted') {
      showToast('Mobile push reminders enabled.');
    }
  };

  // Greeting & subtitle for top banner
  const greeting = useMemo(() => {
    const h = now.getHours();
    if (h < 12) return t.goodMorning;
    if (h < 17) return t.goodAfternoon;
    return t.goodEvening;
  }, [now, t.goodMorning, t.goodAfternoon, t.goodEvening]);

  const headerSubtitle = useMemo(() => {
    if (tab === 'today') return `${t.shift} ${shiftStartStr} – ${shiftEndStr}`;
    if (tab === 'tasks') return `${todoStats.openCount} ${t.openTasks.toLowerCase()} · ${todoStats.dueTodayCount} ${t.dueToday.toLowerCase()}`;
    if (tab === 'leave') return `${currentYear} · ${employee.department}`;
    if (tab === 'days') return calMonth.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    if (tab === 'menu') return `${employee.empCode} · ${employee.department}`;
    if (tab === 'pay') return latestPayslip ? formatPeriodLabel(latestPayslip.period) : `${currentYear}`;
    if (tab === 'loans') return `PKR ${formatPkrNumber(activeLoanTotal)} active`;
    if (tab === 'claims') return `${myClaims.length} claim(s)`;
    return cfg.companyName;
  }, [
    tab,
    t.shift,
    t.openTasks,
    t.dueToday,
    shiftStartStr,
    shiftEndStr,
    todoStats.openCount,
    todoStats.dueTodayCount,
    calMonth,
    latestPayslip,
    currentYear,
    employee.empCode,
    employee.department,
    activeLoanTotal,
    myClaims.length,
    cfg.companyName,
  ]);

  const empInitials = employee.fullName
    .split(' ')
    .map((n) => n[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  // PIN lock screen
  if (!pinUnlocked && employee.mobilePin) {
    const expectedPin = employee.mobilePin;
    const handlePinDigit = (digit: string) => {
      if (pinEntry.length >= 6) return;
      const next = pinEntry + digit;
      setPinEntry(next);
      setPinError('');
      if (next === expectedPin) {
        if (typeof window !== 'undefined') {
          window.sessionStorage.setItem(pinStorageKey, expectedPin);
        }
        setPinUnlocked(true);
      } else if (next.length >= expectedPin.length) {
        setPinError('Incorrect PIN. Please try again.');
        window.setTimeout(() => setPinEntry(''), 350);
      }
    };

    return (
      <div className="min-h-screen bg-gradient-to-br from-[#312E81] via-[#4F46E5] to-[#6D28D9] text-white flex flex-col items-center justify-center p-6">
        <div className="w-full max-w-xs space-y-6 text-center">
          <img
            src={APP_ICON_URL}
            alt="PowerSoft360-CRM"
            className="w-20 h-20 mx-auto rounded-2xl shadow-lg bg-white p-1 object-contain"
          />
          <div>
            <div className="text-xs uppercase tracking-widest text-indigo-200 font-semibold">
              {cfg.companyName}
            </div>
            <h1 className="text-xl font-bold mt-1">{employee.fullName}</h1>
            <p className="text-xs text-indigo-200 mt-0.5">
              Enter your {employee.mobilePin.length}-digit Mobile PIN to unlock PowerSoft360-CRM
            </p>
          </div>

          <div className="flex items-center justify-center gap-3 py-2">
            {Array.from({ length: employee.mobilePin.length }).map((_, idx) => (
              <div
                key={idx}
                className={`w-3.5 h-3.5 rounded-full border-2 border-white/70 transition-all ${
                  idx < pinEntry.length ? 'bg-white scale-110' : 'bg-transparent'
                }`}
              />
            ))}
          </div>

          {pinError && <div className="text-xs text-rose-200 font-medium">{pinError}</div>}

          <div className="grid grid-cols-3 gap-3">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'].map((key, idx) =>
              key === '' ? (
                <div key={idx} />
              ) : (
                <button
                  key={idx}
                  type="button"
                  onClick={() => {
                    if (key === '⌫') setPinEntry((p) => p.slice(0, -1));
                    else handlePinDigit(key);
                  }}
                  className="h-14 rounded-2xl bg-white/15 hover:bg-white/25 active:scale-95 text-lg font-semibold transition-all"
                >
                  {key}
                </button>
              )
            )}
          </div>

          <button
            type="button"
            onClick={onSignOut}
            className="text-xs text-indigo-200 hover:text-white underline"
          >
            Sign out (@{employee.mobileUsername || formatDisplayUsername(employee.mobileLoginEmail || employee.email)})
          </button>
        </div>
      </div>
    );
  }

  const timeMain = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const timeSecs = String(now.getSeconds()).padStart(2, '0');
  const clockDayLabel = now.toLocaleDateString('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });

  // Circular SVG ring constants
  const ringRadius = 64;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringDashOffset = ringCircumference * (1 - workedSummary.progressPct / 100);

  const isMenuSubPage = tab === 'pay' || tab === 'loans' || tab === 'claims' || tab === 'idcard';
  const primaryNavItems: Array<{ id: MobileTab; icon: React.ComponentType<{ className?: string }>; label: string; badge: number }> = [
    { id: 'today', icon: Clock, label: t.tabs.today, badge: 0 },
    { id: 'tasks', icon: ListTodo, label: t.tabs.tasks, badge: todoStats.openCount },
    { id: 'leave', icon: ArrowUpCircle, label: t.tabs.leave, badge: 0 },
    { id: 'days', icon: Calendar, label: t.tabs.days, badge: 0 },
    { id: 'menu', icon: LayoutGrid, label: t.tabs.menu, badge: 0 },
  ];
  const secondaryNavItems: Array<{
    id: 'pay' | 'loans' | 'claims' | 'idcard';
    icon: React.ComponentType<{ className?: string }>;
    label: string;
    metric: string;
    detail: string;
    tint: string;
  }> = [
    {
      id: 'pay',
      icon: FileText,
      label: t.tabs.pay,
      metric: latestPayslip ? `Rs ${formatPkrNumber(latestPayslip.netPay)}` : 'No slips',
      detail: latestPayslip ? formatPeriodLabel(latestPayslip.period) : 'Salary & PDF slips',
      tint: 'bg-indigo-50 text-indigo-600 dark:bg-indigo-950/60 dark:text-indigo-300',
    },
    {
      id: 'loans',
      icon: CreditCard,
      label: t.tabs.loans,
      metric: `Rs ${formatPkrNumber(activeLoanTotal)}`,
      detail: `${myLoans.filter((l) => l.status === 'Active').length} active advance(s)`,
      tint: 'bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-300',
    },
    {
      id: 'claims',
      icon: Receipt,
      label: t.tabs.claims,
      metric: `${myClaims.length} claim${myClaims.length === 1 ? '' : 's'}`,
      detail:
        claimStats.waiting > 0
          ? `Rs ${formatPkrNumber(claimStats.waiting)} waiting`
          : 'Expense reimbursements',
      tint: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-300',
    },
    {
      id: 'idcard',
      icon: IdCard,
      label: t.tabs.idcard,
      metric: employee.empCode,
      detail: 'Digital badge & photo',
      tint: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200',
    },
  ];

  return (
    <div
      dir={lang === 'ur' ? 'rtl' : 'ltr'}
      className="min-h-screen bg-[#F8FAFC] dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col"
    >
      {/* Admin Preview Switcher Strip */}
      {isAdminPreview && (
        <div className="px-4 py-2 bg-slate-900 text-white border-b border-slate-800">
          <div className="max-w-5xl mx-auto flex items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-semibold text-indigo-300 shrink-0">Admin Preview</span>
              {allEmployees.length > 0 && onSwitchPreviewEmployee && (
                <select
                  value={employee.id}
                  onChange={(e) => onSwitchPreviewEmployee(e.target.value)}
                  className="bg-slate-800 border border-slate-700 rounded-md px-2 py-1 text-xs text-white max-w-[210px] truncate"
                >
                  {allEmployees.map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.empCode} · {emp.fullName}
                    </option>
                  ))}
                </select>
              )}
            </div>
            {onExitMobilePreview && (
              <button
                type="button"
                onClick={onExitMobilePreview}
                className="px-3 py-1 rounded-md bg-white/15 hover:bg-white/25 text-white font-medium whitespace-nowrap shrink-0"
              >
                Back to ERP
              </button>
            )}
          </div>
        </div>
      )}

      {/* Responsive Workspace Shell: Thumb-First Mobile + Clean Two-Zone Desktop */}
      <div className="flex-1 w-full max-w-5xl mx-auto flex flex-col md:flex-row md:gap-6 md:px-6 md:py-5">
        {/* Desktop Navigation Rail (hidden on mobile; mobile uses fixed 5-tab bar) */}
        <aside className="hidden md:flex w-64 shrink-0 flex-col justify-between bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-3xl p-4 h-[calc(100vh-5rem)] sticky top-5">
          <div className="space-y-5 overflow-y-auto">
            <div className="flex items-center gap-3 pb-4 border-b border-slate-100 dark:border-slate-800">
              {employee.avatarUrl ? (
                <img
                  src={employee.avatarUrl}
                  alt={employee.fullName}
                  className="w-11 h-11 rounded-2xl object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                />
              ) : (
                <div className="w-11 h-11 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 flex items-center justify-center text-sm font-bold shrink-0">
                  {empInitials}
                </div>
              )}
              <div className="min-w-0">
                <div className="text-sm font-bold truncate">{employee.fullName}</div>
                <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                  {employee.empCode} · {cfg.companyName}
                </div>
              </div>
            </div>

            <div className="space-y-1">
              <div className="px-2.5 pb-1 text-[11px] font-semibold text-slate-400">
                Workspace
              </div>
              {primaryNavItems
                .filter((i) => i.id !== 'menu')
                .map((item) => {
                  const Icon = item.icon;
                  const active = tab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setTab(item.id)}
                      className={`w-full min-h-[42px] px-3 rounded-xl flex items-center justify-between text-xs font-semibold transition-colors ${
                        active
                          ? 'bg-indigo-600 text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <span className="flex items-center gap-2.5">
                        <Icon className="w-4 h-4 shrink-0" />
                        <span>{item.label}</span>
                      </span>
                      {item.badge > 0 && (
                        <span
                          className={`text-[11px] font-bold tabular-nums ${
                            active ? 'text-indigo-100' : 'text-indigo-600 dark:text-indigo-400'
                          }`}
                        >
                          {item.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
            </div>

            <div className="space-y-1">
              <div className="px-2.5 pb-1 text-[11px] font-semibold text-slate-400">
                {t.moreServices}
              </div>
              {secondaryNavItems.map((item) => {
                const Icon = item.icon;
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTab(item.id)}
                    className={`w-full min-h-[42px] px-3 rounded-xl flex items-center justify-between text-xs font-semibold transition-colors ${
                      active
                        ? 'bg-indigo-600 text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Icon className="w-4 h-4 shrink-0" />
                      <span>{item.label}</span>
                    </span>
                    <ChevronRight className={`w-3.5 h-3.5 ${active ? 'opacity-90' : 'opacity-40'}`} />
                  </button>
                );
              })}
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-1.5">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setNotifOpen(true)}
                className="flex-1 min-h-[40px] px-3 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200/70 dark:hover:bg-slate-700 text-xs font-semibold flex items-center justify-center gap-1.5"
              >
                <Bell className="w-3.5 h-3.5" />
                <span>{t.notifications}</span>
                {totalAlertCount > 0 && (
                  <span className="text-rose-600 dark:text-rose-400 font-bold tabular-nums">
                    ({totalAlertCount})
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setLang((prev) => (prev === 'en' ? 'ur' : 'en'))}
                className="min-h-[40px] px-3 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200/70 dark:hover:bg-slate-700 text-xs font-semibold"
              >
                {lang === 'en' ? 'اردو' : 'EN'}
              </button>
            </div>
            <button
              type="button"
              onClick={onSignOut}
              className="w-full min-h-[40px] px-3 rounded-xl text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-xs font-semibold flex items-center justify-center gap-1.5"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>{t.signOut}</span>
            </button>
          </div>
        </aside>

        {/* Main Content Column */}
        <div className="flex-1 min-w-0 flex flex-col">
          {/* Compact Sticky Mobile App Bar (<= 56px, clean 3-zone layout) */}
          <header className="sticky top-0 z-30 h-14 px-4 bg-white/90 dark:bg-slate-900/90 backdrop-blur-md border-b border-slate-200/80 dark:border-slate-800 md:rounded-2xl md:border md:mb-4 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              {isMenuSubPage ? (
                <button
                  type="button"
                  onClick={() => setTab('menu')}
                  className="md:hidden min-w-[44px] min-h-[44px] -ml-2 rounded-xl flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                  aria-label={t.backToMenu}
                >
                  <ArrowLeft className="w-5 h-5" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setTab('menu')}
                  className="md:hidden shrink-0 rounded-full focus-visible:outline-2 focus-visible:outline-indigo-600"
                  aria-label="Open menu and profile"
                >
                  {employee.avatarUrl ? (
                    <img
                      src={employee.avatarUrl}
                      alt={employee.fullName}
                      className="w-9 h-9 rounded-full object-cover border border-slate-200 dark:border-slate-700"
                    />
                  ) : (
                    <div className="w-9 h-9 rounded-full bg-indigo-600 text-white flex items-center justify-center text-xs font-bold">
                      {empInitials}
                    </div>
                  )}
                </button>
              )}

              <div className="min-w-0">
                <h1 className="text-base font-bold tracking-tight leading-tight truncate">
                  {t.tabs[tab]}
                </h1>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate leading-tight tabular-nums">
                  {headerSubtitle}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <img
                src={APP_ICON_URL}
                alt="PowerSoft360-CRM"
                className="w-7 h-7 rounded-lg object-contain shrink-0 mr-1"
              />
              <button
                type="button"
                onClick={() => setNotifOpen(true)}
                className="relative min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label={t.notifications}
              >
                <Bell className="w-5 h-5" />
                {totalAlertCount > 0 && (
                  <span className="absolute top-1.5 right-1.5 min-w-[16px] h-[16px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                    {totalAlertCount > 9 ? '9+' : totalAlertCount}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setLang((prev) => (prev === 'en' ? 'ur' : 'en'))}
                className="min-h-[44px] px-2.5 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                {lang === 'en' ? 'اردو' : 'EN'}
              </button>
            </div>
          </header>

          <OfflineIndicator pendingCount={offlineQueue.length} />

          {/* Pending Offline Sync Bar */}
          {isOnline && offlineQueue.length > 0 && (
            <div className="mx-4 md:mx-0 mt-3 px-3.5 py-2.5 rounded-2xl bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800 flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 text-indigo-900 dark:text-indigo-200 font-medium">
                <CloudUpload className="w-4 h-4 text-indigo-600 shrink-0" />
                <span>{offlineQueue.length} offline punch(es) waiting to sync</span>
              </div>
              <button
                type="button"
                disabled={syncingOffline}
                onClick={syncOfflineQueue}
                className="min-h-[36px] px-3 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold whitespace-nowrap shrink-0"
              >
                {syncingOffline ? 'Syncing...' : t.syncNow}
              </button>
            </div>
          )}

          {/* Live Triggered Task Reminder Banner */}
          {liveTodoBanner && liveTodoBanner.status !== 'Completed' && (
            <div className="mx-4 md:mx-0 mt-3 p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2.5 min-w-0">
                  <BellRing className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                      {liveTodoBanner.title}
                    </div>
                    <div className="text-[11px] text-slate-600 dark:text-slate-300 tabular-nums mt-0.5">
                      {liveTodoBanner.taskType && liveTodoBanner.taskType !== 'No type'
                        ? `${liveTodoBanner.taskType} · `
                        : ''}
                      Due {formatShortDate(liveTodoBanner.dueDate)}
                      {liveTodoBanner.dueTime ? ` · ${liveTodoBanner.dueTime}` : ''}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setLiveTodoBanner(null)}
                  className="min-w-[32px] min-h-[32px] flex items-center justify-center rounded-full text-slate-400 hover:text-slate-600"
                  aria-label="Dismiss reminder"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    const target = liveTodoBanner;
                    setLiveTodoBanner(null);
                    await toggleTodoStatus(target, 'Completed');
                    showToast('Task completed.');
                  }}
                  className="min-h-[38px] px-3 rounded-xl bg-emerald-600 text-white text-xs font-semibold"
                >
                  {t.markDone}
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const target = liveTodoBanner;
                    setLiveTodoBanner(null);
                    await snoozeTodoNotification(target.id, 15);
                    showToast('Reminder snoozed for 15 min.');
                  }}
                  className="min-h-[38px] px-3 rounded-xl bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-200 text-xs font-semibold"
                >
                  {t.snooze15}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLiveTodoBanner(null);
                    setTab('tasks');
                  }}
                  className="min-h-[38px] px-3 rounded-xl text-xs font-semibold text-indigo-700 dark:text-indigo-300"
                >
                  {t.viewAllTasks}
                </button>
              </div>
            </div>
          )}

          {/* Toast feedback */}
          {toast && (
            <div className="mx-4 md:mx-0 mt-3 px-4 py-2.5 rounded-2xl bg-emerald-600 text-white text-xs font-medium shadow-sm flex items-center justify-between gap-2">
              <span>{toast}</span>
              <button type="button" onClick={() => setToast(null)} className="opacity-80 hover:opacity-100">
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Screen Body */}
          <main className="flex-1 px-4 md:px-0 pt-3.5 pb-24 md:pb-8 space-y-3.5">
            {/* ======================== 1. TODAY (STREAMLINED HERO + GLANCE) ======================== */}
            {tab === 'today' && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 items-start">
                {/* Primary Focus Card: Live Clock, Shift Ring, Punch CTA & Integrated GPS */}
                <section className="lg:col-span-7 bg-white dark:bg-slate-900 rounded-3xl p-4 sm:p-5 border border-slate-200/80 dark:border-slate-800 shadow-xs space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-slate-500 dark:text-slate-400 truncate">
                        {greeting}, {employee.fullName.split(' ')[0]} · {clockDayLabel}
                      </div>
                      <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 mt-0.5 tabular-nums">
                        {isCurrentlyPunchedIn && latestInEvent
                          ? `${t.atWorkSince} ${latestInEvent.timeHHMM}`
                          : latestTodayEvent?.action === 'out'
                          ? `${t.checkedOutAt} ${latestTodayEvent.timeHHMM}`
                          : t.notPunchedYet}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setShowGpsDetails((s) => !s)}
                        className="min-h-[36px] px-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200/70 dark:border-slate-700 flex items-center gap-1.5 text-[11px] font-semibold"
                        title="Tap to view GPS & Office Coordinates"
                      >
                        <Navigation
                          className={`w-3.5 h-3.5 ${
                            gps.status === 'ready'
                              ? gps.inGeofence
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-amber-600 dark:text-amber-400'
                              : 'text-slate-400'
                          }`}
                        />
                        <span className="max-w-[115px] truncate">
                          {gps.status === 'acquiring'
                            ? 'GPS...'
                            : gps.status === 'error'
                            ? 'No GPS'
                            : gps.inGeofence
                            ? cfg.officeName
                            : `${gps.distanceMeters}m away`}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={refreshGps}
                        className="min-w-[36px] min-h-[36px] rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200/70 dark:border-slate-700 flex items-center justify-center text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                        title={t.refresh}
                        aria-label={t.refresh}
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {showGpsDetails && (
                    <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700 text-[11px] space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-500 dark:text-slate-400">Your Device GPS</span>
                        <span className="font-mono font-medium text-slate-800 dark:text-slate-200">
                          {typeof gps.lat === 'number' && typeof gps.lng === 'number'
                            ? `${gps.lat.toFixed(5)}, ${gps.lng.toFixed(5)} (±${gps.accuracyMeters || 0}m)`
                            : gps.errorMsg || 'Waiting for GPS...'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-500 dark:text-slate-400">
                          Saved Office ({cfg.officeName})
                        </span>
                        <span className="font-mono font-medium text-slate-800 dark:text-slate-200">
                          {cfg.officeLat.toFixed(5)}, {cfg.officeLng.toFixed(5)} ({cfg.geofenceRadiusMeters}m)
                        </span>
                      </div>
                      {gps.status === 'ready' && (gps.accuracyMeters || 0) > 250 && (
                        <div className="pt-1 text-[10px] text-amber-700 dark:text-amber-300">
                          Coarse network location (±{gps.accuracyMeters}m). Enable Precise GPS on your phone or ask HR to verify Saved Office coordinates on Google Maps.
                        </div>
                      )}
                    </div>
                  )}

                  {/* Compact Horizontal Ring + Digital Clock */}
                  <div className="flex items-center gap-4 py-1">
                    <div className="relative w-28 h-28 shrink-0 flex items-center justify-center">
                      <svg className="w-full h-full -rotate-90" viewBox="0 0 148 148">
                        <circle
                          cx="74"
                          cy="74"
                          r={ringRadius}
                          fill="none"
                          stroke="currentColor"
                          className="text-slate-100 dark:text-slate-800"
                          strokeWidth="10"
                        />
                        <circle
                          cx="74"
                          cy="74"
                          r={ringRadius}
                          fill="none"
                          stroke="url(#myhrRingGrad)"
                          strokeWidth="10"
                          strokeLinecap="round"
                          strokeDasharray={ringCircumference}
                          strokeDashoffset={ringDashOffset}
                        />
                        <defs>
                          <linearGradient id="myhrRingGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                            <stop offset="0%" stopColor="#4F46E5" />
                            <stop offset="100%" stopColor="#6366F1" />
                          </linearGradient>
                        </defs>
                      </svg>
                      <div className="absolute inset-0 flex flex-col items-center justify-center">
                        <span className="text-xs font-extrabold tabular-nums text-indigo-600 dark:text-indigo-400">
                          {workedSummary.active ? workedSummary.text.split(' ')[0] : '0:00'}
                        </span>
                        <span className="text-[10px] text-slate-400">{t.worked}</span>
                      </div>
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="text-4xl font-extrabold tracking-tight tabular-nums text-slate-900 dark:text-slate-100">
                        {timeMain}
                        <span className="text-base font-semibold text-slate-400 ml-0.5 tabular-nums">
                          :{timeSecs}
                        </span>
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                        {t.shift} {shiftStartStr} – {shiftEndStr}
                        {gps.status === 'ready' ? ` · ±${gps.accuracyMeters}m` : ''}
                      </div>
                    </div>
                  </div>

                  {/* Press-and-Hold Punch Button */}
                  {(() => {
                    const primaryAction: 'in' | 'out' = isCurrentlyPunchedIn ? 'out' : 'in';
                    const alternateAction: 'in' | 'out' = isCurrentlyPunchedIn ? 'in' : 'out';
                    const isOut = primaryAction === 'out';
                    return (
                      <div className="space-y-2">
                        <button
                          type="button"
                          disabled={submittingPunch}
                          onPointerDown={() => startHold(primaryAction)}
                          onPointerUp={stopHold}
                          onPointerLeave={stopHold}
                          onPointerCancel={stopHold}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              triggerPunch(primaryAction);
                            }
                          }}
                          className={`relative overflow-hidden w-full min-h-[50px] rounded-2xl font-semibold text-sm text-white select-none touch-none transition-transform active:scale-[0.99] flex items-center justify-center gap-2 ${
                            isOut
                              ? 'bg-rose-600 hover:bg-rose-700'
                              : 'bg-indigo-600 hover:bg-indigo-700'
                          }`}
                        >
                          {holdProgress > 0 && (
                            <span
                              className="absolute inset-y-0 left-0 bg-white/25 transition-none"
                              style={{ width: `${holdProgress}%` }}
                            />
                          )}
                          <span className="relative z-10 flex items-center gap-2">
                            {isOut ? <LogOut className="w-4 h-4" /> : <LogIn className="w-4 h-4" />}
                            {submittingPunch
                              ? 'Recording...'
                              : isOut
                              ? t.holdToPunchOut
                              : t.holdToPunchIn}
                          </span>
                        </button>

                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs pt-0.5">
                          <button
                            type="button"
                            disabled={submittingPunch}
                            onClick={() => triggerPunch(alternateAction)}
                            className="font-semibold text-indigo-600 dark:text-indigo-400 hover:underline min-h-[32px]"
                          >
                            {alternateAction === 'in' ? t.punchInInstead : t.punchOutInstead}
                          </button>

                          {cfg.allowOfflinePunch !== false && (
                            <label className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400 cursor-pointer min-h-[32px]">
                              <input
                                type="checkbox"
                                checked={logOfflineMode || !isOnline}
                                disabled={!isOnline}
                                onChange={(e) => setLogOfflineMode(e.target.checked)}
                                className="rounded border-slate-300 text-indigo-600"
                              />
                              <WifiOff className="w-3.5 h-3.5" />
                              <span>{t.saveOfflineToggle}</span>
                            </label>
                          )}
                        </div>
                      </div>
                    );
                  })()}
                </section>

                {/* Right / Below Glance Stack: Compact Punches + My Tasks */}
                <div className="lg:col-span-5 space-y-3.5">
                  {/* Compact 2-Stat Row: Today's Punches & Leave Snapshot */}
                  <div className="grid grid-cols-2 gap-3">
                    <div className="bg-white dark:bg-slate-900 rounded-2xl p-3.5 border border-slate-200/80 dark:border-slate-800">
                      <div className="text-[11px] font-semibold text-slate-400">{t.punchesToday}</div>
                      {todayPunchEvents.length === 0 ? (
                        <div className="text-xs font-medium text-slate-500 mt-1">{t.noPunchesToday}</div>
                      ) : (
                        <div className="mt-1 space-y-1.5">
                          {todayPunchEvents.slice(0, 2).map((ev) => (
                            <div key={ev.id} className="text-xs tabular-nums">
                              <div className="flex items-center justify-between gap-1">
                                <span className="font-bold text-slate-900 dark:text-slate-100">
                                  {ev.action === 'in' ? 'In' : 'Out'} {ev.timeHHMM}
                                </span>
                                <span className="text-[11px] text-slate-500 truncate max-w-[75px]">
                                  {ev.offline ? 'Offline' : ev.locationLabel}
                                </span>
                              </div>
                              {ev.action === 'out' && ev.reason && (
                                <div className="text-[10px] text-rose-600 dark:text-rose-400 truncate mt-0.5" title={ev.reason}>
                                  {ev.reason}
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => setTab('leave')}
                      className="bg-white dark:bg-slate-900 rounded-2xl p-3.5 border border-slate-200/80 dark:border-slate-800 text-left hover:border-indigo-300 dark:hover:border-indigo-700 transition-colors"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-semibold text-slate-400">{t.tabs.leave}</span>
                        <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                      </div>
                      <div className="text-lg font-extrabold tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                        {leaveBalanceCards.reduce((s, b) => (b.isUnlimited ? s : s + b.remaining), 0)}{' '}
                        <span className="text-xs font-medium text-slate-500">days left</span>
                      </div>
                      <div className="text-[11px] text-slate-500 tabular-nums">
                        {myLeaves.filter((l) => l.status === 'Pending').length} pending
                      </div>
                    </button>
                  </div>

                  {/* My To-Do Compact Card */}
                  <div className="bg-white dark:bg-slate-900 rounded-3xl p-4 border border-slate-200/80 dark:border-slate-800 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <div className="text-sm font-bold">{t.myTodosTitle}</div>
                        <div className="text-[11px] text-slate-500 tabular-nums">
                          {todoStats.openCount} {t.openTasks} · {todoStats.dueTodayCount} {t.dueToday}
                          {todoStats.overdueCount > 0 ? ` · ${todoStats.overdueCount} ${t.overdue}` : ''}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setTab('tasks')}
                        className="min-h-[36px] px-3 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200/70 text-xs font-semibold text-indigo-600 dark:text-indigo-400 shrink-0"
                      >
                        {t.viewAllTasks}
                      </button>
                    </div>

                    {triggeredTodoAlerts.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setNotifOpen(true)}
                        className="w-full p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 flex items-center justify-between gap-2 text-left"
                      >
                        <div className="flex items-center gap-2 text-xs font-semibold text-amber-800 dark:text-amber-200">
                          <BellRing className="w-4 h-4 shrink-0 text-amber-600" />
                          <span>
                            {triggeredTodoAlerts.length} reminder{triggeredTodoAlerts.length === 1 ? '' : 's'} due
                          </span>
                        </div>
                        <ChevronRight className="w-4 h-4 text-amber-600 shrink-0" />
                      </button>
                    )}

                    <form onSubmit={handleQuickAddTodo} className="flex items-center gap-2">
                      <input
                        type="text"
                        value={quickTodoTitle}
                        onChange={(e) => setQuickTodoTitle(e.target.value)}
                        placeholder={t.quickAddPlaceholder}
                        className="flex-1 min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                      />
                      <button
                        type="submit"
                        disabled={savingTodo || !quickTodoTitle.trim()}
                        className="min-h-[44px] px-3.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold disabled:opacity-50 shrink-0"
                      >
                        {t.addTask}
                      </button>
                    </form>

                    {myTodos
                      .filter((item) => item.status !== 'Completed')
                      .slice(0, 2)
                      .map((item) => (
                        <div
                          key={item.id}
                          className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800"
                        >
                          <button
                            type="button"
                            onClick={() => toggleTodoStatus(item, 'Completed')}
                            className="min-w-[40px] min-h-[40px] -ml-1 flex items-center justify-center text-slate-400 hover:text-emerald-600 shrink-0"
                            aria-label="Mark complete"
                          >
                            <Circle className="w-5 h-5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setTab('tasks')}
                            className="flex-1 min-w-0 text-left"
                          >
                            <div className="text-xs font-semibold truncate">{item.title}</div>
                            <div className="text-[11px] text-slate-500 tabular-nums truncate">
                              {item.taskType && item.taskType !== 'No type' ? `${item.taskType} · ` : ''}
                              {formatShortDate(item.dueDate)}
                              {item.dueTime ? ` · ${item.dueTime}` : ''}
                            </div>
                          </button>
                          <span
                            className={`text-[11px] font-semibold shrink-0 ${
                              item.dueDate < todayStr
                                ? 'text-rose-600 dark:text-rose-400'
                                : item.dueDate === todayStr
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-slate-500'
                            }`}
                          >
                            {item.priority === 'Medium' ? 'Normal' : item.priority}
                          </span>
                        </div>
                      ))}
                  </div>
                </div>
              </div>
            )}

          {/* ======================== 1B. MY TO-DO LIST ======================== */}
          {tab === 'tasks' && (
            <>
              {/* Summary Strip */}
              <div className="grid grid-cols-3 gap-2.5">
                <div className="bg-white dark:bg-slate-900 rounded-2xl p-3 border border-slate-100 dark:border-slate-800 text-center">
                  <div className="text-lg font-extrabold tabular-nums text-indigo-600">
                    {todoStats.openCount}
                  </div>
                  <div className="text-[11px] text-slate-500 font-medium">{t.openTasks}</div>
                </div>
                <div className="bg-white dark:bg-slate-900 rounded-2xl p-3 border border-slate-100 dark:border-slate-800 text-center">
                  <div className="text-lg font-extrabold tabular-nums text-rose-600">
                    {todoStats.overdueCount}
                  </div>
                  <div className="text-[11px] text-slate-500 font-medium">{t.overdue}</div>
                </div>
                <div className="bg-white dark:bg-slate-900 rounded-2xl p-3 border border-slate-100 dark:border-slate-800 text-center">
                  <div className="text-lg font-extrabold tabular-nums text-emerald-600">
                    {todoStats.doneCount}
                  </div>
                  <div className="text-[11px] text-slate-500 font-medium">{t.done}</div>
                </div>
              </div>

              {/* Create Task CTA + Quick Add */}
              <div className="bg-white dark:bg-slate-900 rounded-3xl p-4 shadow-xs border border-slate-100 dark:border-slate-800 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-sm font-bold">{t.myTodosTitle}</div>
                  <button
                    type="button"
                    onClick={openNewTodoModal}
                    className="min-h-[42px] px-3.5 rounded-xl bg-gradient-to-r from-[#4F46E5] to-[#7C3AED] text-white text-xs font-semibold flex items-center gap-1.5 shadow-xs"
                  >
                    <Plus className="w-4 h-4" />
                    {t.newTaskBtn.replace(/^\+\s*/, '')}
                  </button>
                </div>

                <form onSubmit={handleQuickAddTodo} className="flex items-center gap-2">
                  <input
                    type="text"
                    value={quickTodoTitle}
                    onChange={(e) => setQuickTodoTitle(e.target.value)}
                    placeholder={t.quickAddPlaceholder}
                    className="flex-1 min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                  />
                  <button
                    type="submit"
                    disabled={savingTodo || !quickTodoTitle.trim()}
                    className="min-h-[44px] px-4 rounded-xl bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 text-xs font-semibold disabled:opacity-50"
                  >
                    {t.addTask}
                  </button>
                </form>

                {/* Filter Tabs & Search */}
                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                  {(
                    [
                      { id: 'open', label: `${t.openTasks} (${todoStats.openCount})` },
                      { id: 'today', label: `${t.dueToday} (${todoStats.dueTodayCount})` },
                      { id: 'overdue', label: `${t.overdue} (${todoStats.overdueCount})` },
                      { id: 'completed', label: `${t.done} (${todoStats.doneCount})` },
                      { id: 'all', label: `${t.all} (${todoStats.totalCount})` },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setTodoFilter(f.id)}
                      className={`min-h-[36px] px-3 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                        todoFilter === f.id
                          ? 'bg-indigo-600 text-white'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={todoSearch}
                      onChange={(e) => setTodoSearch(e.target.value)}
                      placeholder={t.searchTasksPlaceholder}
                      className="w-full min-h-[40px] pl-8 pr-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                    />
                  </div>
                  <select
                    value={todoTypeFilter}
                    onChange={(e) => setTodoTypeFilter(e.target.value)}
                    className="min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs"
                  >
                    <option value="ALL">All types</option>
                    {availableTaskTypes.map((tp) => (
                      <option key={tp} value={tp}>
                        {tp}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Tasks List */}
              {filteredTodos.length === 0 ? (
                <div className="bg-white dark:bg-slate-900 rounded-3xl p-6 text-center text-xs text-slate-500 border border-slate-100 dark:border-slate-800">
                  {t.noTasksFound}
                </div>
              ) : (
                <div className="space-y-2.5">
                  {filteredTodos.map((item) => {
                    const isDone = item.status === 'Completed';
                    const isOverdue = !isDone && item.dueDate < todayStr;
                    const isDueToday = !isDone && item.dueDate === todayStr;
                    const isAssignedByOther =
                      Boolean(item.createdByName) &&
                      item.createdByName?.trim().toLowerCase() !== employee.fullName.trim().toLowerCase();
                    const isAlertActive = triggeredTodoAlerts.some((a) => a.todo.id === item.id);

                    return (
                      <div
                        key={item.id}
                        className={`bg-white dark:bg-slate-900 rounded-3xl p-4 border shadow-xs space-y-2.5 ${
                          isAlertActive
                            ? 'border-amber-300 dark:border-amber-700'
                            : 'border-slate-100 dark:border-slate-800'
                        }`}
                      >
                        <div className="flex items-start gap-2.5">
                          <button
                            type="button"
                            onClick={() => toggleTodoStatus(item, isDone ? 'Pending' : 'Completed')}
                            className={`min-w-[44px] min-h-[44px] -ml-1.5 -mt-1 flex items-center justify-center rounded-xl shrink-0 ${
                              isDone ? 'text-emerald-600' : 'text-slate-400 hover:text-indigo-600'
                            }`}
                            aria-label={isDone ? 'Reopen task' : 'Complete task'}
                          >
                            {isDone ? (
                              <CheckCircle2 className="w-6 h-6" />
                            ) : (
                              <Circle className="w-6 h-6" />
                            )}
                          </button>

                          <div className="flex-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`text-sm font-bold leading-snug ${
                                  isDone ? 'line-through text-slate-400' : ''
                                }`}
                              >
                                {item.title}
                              </span>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5 mt-1 text-xs">
                              {item.taskType && item.taskType !== 'No type' && (
                                <span className="font-semibold text-indigo-600 dark:text-indigo-400">
                                  {item.taskType}
                                  <span className="text-slate-300 dark:text-slate-700 mx-1">·</span>
                                </span>
                              )}
                              <span
                                className={`font-semibold ${
                                  item.priority === 'Urgent'
                                    ? 'text-rose-600 dark:text-rose-400'
                                    : item.priority === 'High'
                                    ? 'text-amber-600 dark:text-amber-400'
                                    : 'text-slate-500'
                                }`}
                              >
                                {item.priority === 'Medium' ? 'Normal' : item.priority}
                              </span>
                              <span className="text-slate-300 dark:text-slate-700">·</span>
                              <span
                                className={`tabular-nums font-medium ${
                                  isOverdue
                                    ? 'text-rose-600 font-semibold'
                                    : isDueToday
                                    ? 'text-amber-600 font-semibold'
                                    : 'text-slate-500'
                                }`}
                              >
                                {formatShortDate(item.dueDate)}
                                {item.dueTime ? ` ${item.dueTime}` : ''}
                              </span>
                              <span className="text-slate-400 truncate">
                                · {isAssignedByOther ? `${t.assignedByHr}: ${item.createdByName}` : t.personalTask}
                              </span>
                            </div>

                            {item.notes && (
                              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 leading-relaxed">
                                {item.notes}
                              </p>
                            )}
                          </div>
                        </div>

                        {/* Touch Actions */}
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleToggleTodoReminder(item)}
                              className={`min-h-[38px] px-2.5 rounded-xl text-xs font-semibold flex items-center gap-1 border ${
                                item.notifyEnabled
                                  ? 'bg-indigo-50 dark:bg-indigo-950/50 border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300'
                                  : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-500'
                              }`}
                            >
                              {item.notifyEnabled ? (
                                <BellRing className="w-3.5 h-3.5" />
                              ) : (
                                <BellOff className="w-3.5 h-3.5" />
                              )}
                              <span>{item.notifyEnabled ? 'Alert on' : 'Muted'}</span>
                            </button>

                            {isAlertActive && !isDone && (
                              <button
                                type="button"
                                onClick={async () => {
                                  await snoozeTodoNotification(item.id, 15);
                                  showToast('Snoozed for 15 minutes.');
                                }}
                                className="min-h-[38px] px-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-300 text-xs font-semibold flex items-center gap-1"
                              >
                                <AlarmClock className="w-3.5 h-3.5" />
                                <span>15m</span>
                              </button>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditTodoModal(item)}
                              className="min-h-[38px] min-w-[38px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 flex items-center justify-center"
                              aria-label="Edit task"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>

                            {confirmDeleteTodoId === item.id ? (
                              <button
                                type="button"
                                onClick={async () => {
                                  setConfirmDeleteTodoId(null);
                                  await deleteTodoItem(item.id);
                                  showToast('Task deleted.');
                                }}
                                className="min-h-[38px] px-2.5 rounded-xl bg-rose-600 text-white text-xs font-semibold"
                              >
                                Confirm
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteTodoId(item.id)}
                                className="min-h-[38px] min-w-[38px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-rose-600 flex items-center justify-center"
                                aria-label="Delete task"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {/* ======================== 2. DAYS ======================== */}
          {tab === 'days' && (
            <>
              <div className="bg-white dark:bg-slate-900 rounded-3xl p-4 shadow-xs border border-slate-100 dark:border-slate-800 space-y-4">
                <div className="flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() =>
                      setCalMonth((d) => new Date(d.getFullYear(), d.getMonth() - 1, 1))
                    }
                    className="w-8 h-8 rounded-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-600 dark:text-slate-300"
                    aria-label="Previous month"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <div className="text-sm font-bold">
                    {calMonth.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setCalMonth((d) => new Date(d.getFullYear(), d.getMonth() + 1, 1))
                    }
                    className="w-8 h-8 rounded-full bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-slate-600 dark:text-slate-300"
                    aria-label="Next month"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-semibold text-slate-400">
                  {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => (
                    <div key={i} className="py-1">
                      {d}
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-7 gap-1.5 text-center">
                  {calendarDays.map((cell, idx) => {
                    if (!cell.dateIso || cell.dayNum === null) {
                      return <div key={idx} className="h-10" />;
                    }
                    const isSelected = selectedDayIso === cell.dateIso;
                    const bgClass =
                      cell.status === 'present'
                        ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200'
                        : cell.status === 'absent'
                        ? 'bg-rose-50 dark:bg-rose-950/40 text-rose-900 dark:text-rose-200'
                        : cell.status === 'half'
                        ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200'
                        : cell.status === 'leave'
                        ? 'bg-indigo-50 dark:bg-indigo-950/40 text-indigo-900 dark:text-indigo-200'
                        : 'bg-slate-50/70 dark:bg-slate-800/40 text-slate-500';
                    const dotColor =
                      cell.status === 'present'
                        ? 'bg-emerald-500'
                        : cell.status === 'absent'
                        ? 'bg-rose-500'
                        : cell.status === 'half'
                        ? 'bg-amber-500'
                        : cell.status === 'leave'
                        ? 'bg-indigo-500'
                        : '';

                    return (
                      <button
                        key={cell.dateIso}
                        type="button"
                        onClick={() => setSelectedDayIso(cell.dateIso || todayStr)}
                        className={`h-10 rounded-xl flex flex-col items-center justify-center text-xs font-semibold tabular-nums transition-all ${bgClass} ${
                          isSelected ? 'ring-2 ring-indigo-600' : ''
                        }`}
                      >
                        <span>{cell.dayNum}</span>
                        {dotColor && <span className={`w-1.5 h-1.5 rounded-full mt-0.5 ${dotColor}`} />}
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center justify-center gap-4 pt-1 text-[11px] text-slate-500">
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-emerald-500" /> {t.present}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-rose-500" /> {t.absent}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-amber-500" /> {t.halfDay}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2 h-2 rounded-full bg-indigo-500" /> {t.leave}
                  </span>
                </div>
              </div>

              {/* 4 Summary Tiles */}
              <div className="grid grid-cols-4 gap-2">
                {[
                  { label: t.present, val: monthStats.present, cls: 'text-emerald-600' },
                  { label: t.absent, val: monthStats.absent, cls: 'text-rose-600' },
                  { label: t.late, val: monthStats.late, cls: 'text-amber-600' },
                  { label: t.leave, val: monthStats.leave, cls: 'text-indigo-600' },
                ].map((s) => (
                  <div
                    key={s.label}
                    className="bg-white dark:bg-slate-900 rounded-2xl py-3 px-2 text-center border border-slate-100 dark:border-slate-800 shadow-xs"
                  >
                    <div className={`text-lg font-extrabold tabular-nums ${s.cls}`}>{s.val}</div>
                    <div className="text-[11px] text-slate-500">{s.label}</div>
                  </div>
                ))}
              </div>

              {/* Month Log List */}
              <div className="bg-white dark:bg-slate-900 rounded-3xl divide-y divide-slate-100 dark:divide-slate-800 border border-slate-100 dark:border-slate-800 overflow-hidden shadow-xs">
                {monthLogs.length === 0 ? (
                  <div className="p-5 text-center text-xs text-slate-500">
                    No attendance logs recorded for {monthKey}.
                  </div>
                ) : (
                  monthLogs.map((log) => {
                    const shiftM = timeToMinutes(shiftStartStr);
                    const inM = timeToMinutes(log.checkIn);
                    const lateMins =
                      shiftM !== null && inM !== null && inM > shiftM ? inM - shiftM : 0;
                    const lateLabel =
                      lateMins > 15
                        ? ` · Late ${Math.floor(lateMins / 60)}:${String(lateMins % 60).padStart(2, '0')}`
                        : '';
                    return (
                      <div
                        key={log.id}
                        className={`px-4 py-3 flex items-center justify-between gap-3 ${
                          selectedDayIso === log.date ? 'bg-indigo-50/50 dark:bg-indigo-950/20' : ''
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${
                              log.status === 'Absent'
                                ? 'bg-rose-500'
                                : log.status === 'Half-Day'
                                ? 'bg-amber-500'
                                : 'bg-emerald-500'
                            }`}
                          />
                          <div className="min-w-0">
                            <div className="text-xs font-bold">
                              {new Date(`${log.date}T00:00:00`).toLocaleDateString('en-GB', {
                                weekday: 'short',
                                day: 'numeric',
                                month: 'short',
                              })}
                            </div>
                            <div className="text-[11px] text-slate-500 truncate">
                              {log.status}
                              {lateLabel}
                            </div>
                            {log.punchOutReason && (
                              <div className="text-[11px] text-rose-600 dark:text-rose-400 truncate mt-0.5">
                                Out reason: {log.punchOutReason}
                              </div>
                            )}
                          </div>
                        </div>
                        <div className="text-xs font-semibold tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                          {log.checkIn || '—'} – {log.checkOut || '—'}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </>
          )}

          {/* ======================== 3. PAY ======================== */}
          {tab === 'pay' && (
            <>
              {latestPayslip ? (
                <div className="bg-gradient-to-br from-[#4338CA] via-[#3730A3] to-[#1E1B4B] text-white rounded-3xl p-5 shadow-lg space-y-4">
                  <div>
                    <div className="text-xs text-indigo-200">
                      {t.latestPayslip} · {formatPeriodLabel(latestPayslip.period)}
                    </div>
                    <div className="text-3xl font-extrabold tracking-tight tabular-nums mt-1">
                      <span className="text-base font-semibold mr-1 opacity-80">Rs</span>
                      {formatPkrNumber(latestPayslip.netPay)}
                    </div>
                    <div className="text-xs text-indigo-200 mt-1">
                      {t.netSalary} ·{' '}
                      <span className="font-semibold text-white">
                        {latestPayslip.status === 'Paid' ? t.paid : t.notPaidYet}
                      </span>
                    </div>
                  </div>

                  {(() => {
                    const gross = latestPayslip.baseSalary + latestPayslip.overtimePay;
                    const ded = latestPayslip.absenceDeduction + latestPayslip.loanDeduction;
                    const total = Math.max(1, gross + ded);
                    const earnPct = Math.round((gross / total) * 100);
                    return (
                      <div className="space-y-1.5">
                        <div className="h-2 rounded-full bg-rose-400/90 overflow-hidden">
                          <div
                            className="h-full bg-emerald-400 rounded-full"
                            style={{ width: `${earnPct}%` }}
                          />
                        </div>
                        <div className="flex items-center justify-between text-xs text-indigo-100 tabular-nums">
                          <span>
                            {t.earnings} <strong>{formatPkrNumber(gross)}</strong>
                          </span>
                          <span>
                            {t.deductions} <strong>{formatPkrNumber(ded)}</strong>
                          </span>
                        </div>
                      </div>
                    );
                  })()}

                  <div className="grid grid-cols-2 gap-3 pt-1">
                    <button
                      type="button"
                      onClick={() => setViewingSlip(latestPayslip)}
                      className="min-h-[44px] rounded-2xl bg-white text-indigo-900 font-semibold text-sm flex items-center justify-center gap-2 shadow-xs hover:bg-indigo-50"
                    >
                      <Eye className="w-4 h-4" />
                      {t.view}
                    </button>
                    <button
                      type="button"
                      onClick={() => downloadPayslipPdf(latestPayslip)}
                      className="min-h-[44px] rounded-2xl bg-white/15 hover:bg-white/25 border border-white/20 text-white font-semibold text-sm flex items-center justify-center gap-2"
                    >
                      <Download className="w-4 h-4" />
                      {t.pdf}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="bg-white dark:bg-slate-900 rounded-3xl p-6 text-center text-sm text-slate-500 border border-slate-100 dark:border-slate-800">
                  No payroll slips have been generated for {employee.fullName} yet.
                </div>
              )}

              <div className="space-y-2">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 px-1">
                  {t.allPayslips}
                </div>
                <div className="bg-white dark:bg-slate-900 rounded-3xl divide-y divide-slate-100 dark:divide-slate-800 border border-slate-100 dark:border-slate-800 overflow-hidden shadow-xs">
                  {myPayrolls.length === 0 ? (
                    <div className="p-4 text-xs text-slate-500 text-center">No payslip history.</div>
                  ) : (
                    myPayrolls.map((slip) => (
                      <button
                        key={slip.id}
                        type="button"
                        onClick={() => setViewingSlip(slip)}
                        className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <div className="flex items-center gap-3">
                          <div className="w-9 h-9 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
                            <FileText className="w-4 h-4" />
                          </div>
                          <div>
                            <div className="text-sm font-bold">{formatPeriodLabel(slip.period)}</div>
                            <div className="text-xs text-slate-500">
                              {slip.status === 'Paid' ? t.paid : t.notPaidYet}
                            </div>
                          </div>
                        </div>
                        <div className="text-sm font-bold tabular-nums">
                          Rs {formatPkrNumber(slip.netPay)}
                        </div>
                      </button>
                    ))
                  )}
                </div>
              </div>
            </>
          )}

          {/* ======================== 4. LEAVE ======================== */}
          {tab === 'leave' && (
            <>
              <div className="flex items-center justify-between px-1">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  {t.balance}
                </span>
                <span className="text-xs font-semibold text-slate-400 tabular-nums">{currentYear}</span>
              </div>

              {leaveBalanceCards.length === 0 ? (
                <div className="bg-white dark:bg-slate-900 rounded-3xl p-5 text-center text-xs text-slate-500 border border-slate-100 dark:border-slate-800">
                  No active leave quotas configured yet.
                </div>
              ) : (
                <div className="grid grid-cols-3 gap-2.5">
                  {leaveBalanceCards.map((b) => {
                    const r = 24;
                    const c = 2 * Math.PI * r;
                    const ratio = b.isUnlimited
                      ? 1
                      : Math.min(1, Math.max(0, b.remaining / Math.max(1, b.total)));
                    return (
                      <div
                        key={b.leaveTypeId}
                        className="bg-white dark:bg-slate-900 rounded-3xl p-3 text-center border border-slate-100 dark:border-slate-800 shadow-xs flex flex-col items-center"
                      >
                        <div className="relative w-16 h-16 flex items-center justify-center">
                          <svg className="w-full h-full -rotate-90" viewBox="0 0 60 60">
                            <circle
                              cx="30"
                              cy="30"
                              r={r}
                              fill="none"
                              stroke="currentColor"
                              className="text-slate-100 dark:text-slate-800"
                              strokeWidth="5"
                            />
                            <circle
                              cx="30"
                              cy="30"
                              r={r}
                              fill="none"
                              stroke={b.color}
                              strokeWidth="5"
                              strokeLinecap="round"
                              strokeDasharray={c}
                              strokeDashoffset={c * (1 - ratio)}
                            />
                          </svg>
                          <span className="absolute text-base font-extrabold tabular-nums">
                            {b.isUnlimited ? '∞' : b.remaining}
                          </span>
                        </div>
                        <div className="text-xs font-bold mt-1.5 line-clamp-1">{b.name}</div>
                        <div className="text-[11px] text-slate-400 tabular-nums">
                          {b.isUnlimited
                            ? `${b.used} used`
                            : `of ${b.total}${b.waiting > 0 ? ` · ${b.waiting} waiting` : ''}`}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <button
                type="button"
                disabled={activeLeaveTypes.length === 0}
                onClick={() => {
                  setLeaveForm({
                    leaveTypeId: activeLeaveTypes[0]?.id || '',
                    startDate: todayStr,
                    endDate: todayStr,
                    isHalfDay: false,
                    halfDaySession: 'First Half',
                    reason: '',
                  });
                  setLeaveModalOpen(true);
                }}
                className="w-full min-h-[48px] rounded-2xl bg-gradient-to-r from-[#4F46E5] to-[#7C3AED] text-white font-semibold text-sm shadow-md hover:opacity-95 disabled:opacity-50"
              >
                {t.applyForLeave}
              </button>

              <div className="space-y-2">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 px-1">
                  {t.myApplications}
                </div>
                {myLeaves.length === 0 ? (
                  <div className="bg-white dark:bg-slate-900 rounded-2xl p-5 text-center text-xs text-slate-500 border border-slate-100 dark:border-slate-800">
                    No leave applications submitted yet.
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {myLeaves.map((lv) => {
                      const statusPill =
                        lv.status === 'Approved'
                          ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                          : lv.status === 'Pending'
                          ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300'
                          : 'bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300';
                      const dotCls =
                        lv.status === 'Approved'
                          ? 'bg-emerald-500'
                          : lv.status === 'Pending'
                          ? 'bg-amber-500'
                          : 'bg-rose-500';
                      return (
                        <div
                          key={lv.id}
                          className="bg-white dark:bg-slate-900 rounded-3xl p-4 border border-slate-100 dark:border-slate-800 shadow-xs flex items-center justify-between gap-3"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${dotCls}`} />
                            <div className="min-w-0">
                              <div className="text-sm font-bold truncate">
                                {lv.leaveName} · {lv.daysCount}
                                {lv.isHalfDay ? ' (Half day)' : ''}
                              </div>
                              <div className="text-xs text-slate-500 mt-0.5">
                                {formatShortDate(lv.startDate)}
                                {lv.endDate !== lv.startDate ? ` – ${formatShortDate(lv.endDate)}` : ''}
                              </div>
                            </div>
                          </div>
                          <div className="flex flex-col items-end gap-1.5 shrink-0">
                            <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${statusPill}`}>
                              {lv.status === 'Pending' ? t.waiting : lv.status}
                            </span>
                            {lv.status === 'Pending' && (
                              <button
                                type="button"
                                onClick={async () => {
                                  await withdrawEmployeeLeaveSelf(lv.id);
                                  showToast('Leave application withdrawn.');
                                }}
                                className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
                              >
                                {t.withdraw}
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}

          {/* ======================== 5. LOANS ======================== */}
          {tab === 'loans' && (
            <>
              <div className="bg-white dark:bg-slate-900 rounded-3xl p-4 border border-slate-100 dark:border-slate-800 shadow-xs grid grid-cols-3 gap-2 text-center">
                <div>
                  <div className="text-sm font-extrabold tabular-nums text-indigo-600">
                    {formatPkrNumber(activeLoanTotal)}
                  </div>
                  <div className="text-[11px] text-slate-500">Remaining</div>
                </div>
                <div>
                  <div className="text-sm font-extrabold tabular-nums text-slate-900 dark:text-slate-100">
                    {formatPkrNumber(
                      myLoans
                        .filter((l) => l.status === 'Active')
                        .reduce((s, l) => s + (l.monthlyInstallment || 0), 0)
                    )}
                  </div>
                  <div className="text-[11px] text-slate-500">Monthly Ded.</div>
                </div>
                <div>
                  <div className="text-sm font-extrabold tabular-nums text-emerald-600">
                    {myLoans.filter((l) => l.status === 'Settled').length}
                  </div>
                  <div className="text-[11px] text-slate-500">Settled</div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setLoanModalOpen(true)}
                className="w-full min-h-[48px] rounded-2xl bg-gradient-to-r from-[#4F46E5] to-[#7C3AED] text-white font-semibold text-sm shadow-md hover:opacity-95"
              >
                {t.requestLoan}
              </button>

              <div className="space-y-2.5">
                {myLoans.length === 0 ? (
                  <div className="bg-white dark:bg-slate-900 rounded-3xl p-6 text-center text-xs text-slate-500 border border-slate-100 dark:border-slate-800">
                    No active or requested salary advances or loans.
                  </div>
                ) : (
                  myLoans.map((loan) => {
                    const paidBack = Math.max(0, loan.principalAmount - loan.remainingBalance);
                    const pct = Math.min(100, Math.round((paidBack / Math.max(1, loan.principalAmount)) * 100));
                    const badgeCls =
                      loan.status === 'Active'
                        ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300'
                        : loan.status === 'Settled'
                        ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                        : loan.status === 'Requested'
                        ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300'
                        : 'bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300';
                    return (
                      <div
                        key={loan.id}
                        className="bg-white dark:bg-slate-900 rounded-3xl p-4 border border-slate-100 dark:border-slate-800 shadow-xs space-y-2.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="text-sm font-bold">{loan.loanType}</div>
                            <div className="text-xs text-slate-500">
                              {formatShortDate(loan.issueDate)}
                              {loan.reason ? ` · ${loan.reason}` : ''}
                            </div>
                          </div>
                          <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${badgeCls}`}>
                            {loan.status}
                          </span>
                        </div>
                        <div className="grid grid-cols-3 gap-2 text-xs tabular-nums">
                          <div>
                            <div className="text-slate-400">Principal</div>
                            <div className="font-bold">Rs {formatPkrNumber(loan.principalAmount)}</div>
                          </div>
                          <div>
                            <div className="text-slate-400">Installment</div>
                            <div className="font-bold">Rs {formatPkrNumber(loan.monthlyInstallment)}</div>
                          </div>
                          <div>
                            <div className="text-slate-400">Balance</div>
                            <div className="font-bold text-indigo-600">
                              Rs {formatPkrNumber(loan.remainingBalance)}
                            </div>
                          </div>
                        </div>
                        <div className="h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-indigo-600"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </>
          )}

          {/* ======================== 6. CLAIMS ======================== */}
          {tab === 'claims' && (
            <>
              <div className="bg-white dark:bg-slate-900 rounded-3xl p-4 border border-slate-100 dark:border-slate-800 shadow-xs grid grid-cols-3 gap-2 text-center">
                <div>
                  <div className="text-lg font-extrabold tabular-nums text-amber-600">
                    {formatPkrNumber(claimStats.waiting)}
                  </div>
                  <div className="text-[11px] text-slate-500">{t.waiting}</div>
                </div>
                <div>
                  <div className="text-lg font-extrabold tabular-nums text-indigo-600">
                    {formatPkrNumber(claimStats.toBePaid)}
                  </div>
                  <div className="text-[11px] text-slate-500">{t.toBePaid}</div>
                </div>
                <div>
                  <div className="text-lg font-extrabold tabular-nums text-emerald-600">
                    {formatPkrNumber(claimStats.paidYear)}
                  </div>
                  <div className="text-[11px] text-slate-500">{t.paidThisYear}</div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setClaimModalOpen(true)}
                className="w-full min-h-[48px] rounded-2xl bg-gradient-to-r from-[#4F46E5] to-[#7C3AED] text-white font-semibold text-sm shadow-md hover:opacity-95"
              >
                {t.newClaim}
              </button>

              <div className="space-y-2.5">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 px-1">
                  {t.myClaims}
                </div>
                {myClaims.length === 0 ? (
                  <div className="bg-white dark:bg-slate-900 rounded-3xl p-6 text-center text-xs text-slate-500 border border-slate-100 dark:border-slate-800">
                    No expense claims submitted yet.
                  </div>
                ) : (
                  myClaims.map((cl) => {
                    const step =
                      cl.status === 'Paid' ? 3 : cl.status === 'Approved' ? 2 : cl.status === 'Waiting' ? 1 : 0;
                    const badgeCls =
                      cl.status === 'Paid'
                        ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                        : cl.status === 'Approved'
                        ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300'
                        : cl.status === 'Waiting'
                        ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300'
                        : 'bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300';

                    return (
                      <div
                        key={cl.id}
                        className="bg-white dark:bg-slate-900 rounded-3xl p-4 border border-slate-100 dark:border-slate-800 shadow-xs space-y-3"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-sm font-bold truncate">{cl.title}</div>
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              {cl.claimNumber} · {formatShortDate(cl.claimDate)} · {cl.lines.length} line(s)
                              {cl.receiptPhoto ? ' · 1 photo(s)' : ''}
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            <div className="text-sm font-extrabold tabular-nums">
                              {formatPkrNumber(cl.totalAmount)}
                            </div>
                            <span
                              className={`inline-block mt-0.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${badgeCls}`}
                            >
                              {cl.status}
                            </span>
                          </div>
                        </div>

                        {/* 3-step tracker */}
                        {step > 0 && (
                          <div className="space-y-1">
                            <div className="grid grid-cols-3 gap-1.5">
                              <div className="h-1 rounded-full bg-indigo-600" />
                              <div
                                className={`h-1 rounded-full ${
                                  step >= 2 ? 'bg-indigo-600' : 'bg-slate-100 dark:bg-slate-800'
                                }`}
                              />
                              <div
                                className={`h-1 rounded-full ${
                                  step >= 3 ? 'bg-emerald-500' : 'bg-slate-100 dark:bg-slate-800'
                                }`}
                              />
                            </div>
                            <div className="grid grid-cols-3 text-[11px] font-medium text-slate-400">
                              <span className="text-indigo-600 font-semibold">Sent</span>
                              <span className={`text-center ${step >= 2 ? 'text-indigo-600 font-semibold' : ''}`}>
                                Approved
                              </span>
                              <span className={`text-right ${step >= 3 ? 'text-emerald-600 font-semibold' : ''}`}>
                                Paid
                              </span>
                            </div>
                          </div>
                        )}

                        <div className="flex items-center gap-2 pt-0.5">
                          <button
                            type="button"
                            onClick={() => setViewingClaim(cl)}
                            className="px-3.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
                          >
                            <Eye className="w-3.5 h-3.5" /> {t.view}
                          </button>
                          {cl.status === 'Waiting' && (
                            <button
                              type="button"
                              onClick={async () => {
                                await withdrawEmployeeClaim(cl.id);
                                showToast('Expense claim withdrawn.');
                              }}
                              className="px-3.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                            >
                              {t.withdraw}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </>
          )}

          {/* ======================== 7. ID CARD ======================== */}
          {tab === 'idcard' && (
            <div className="space-y-4">
              {/* Interactive Tap-to-Flip Card */}
              <button
                type="button"
                onClick={() => setCardFlipped((f) => !f)}
                className={`w-full text-left rounded-[28px] overflow-hidden shadow-lg border transition-transform active:scale-[0.99] ${
                  cardTheme === 'Slate'
                    ? 'bg-slate-900 border-slate-700 text-white'
                    : 'bg-white border-slate-200 text-slate-900'
                }`}
              >
                {!cardFlipped ? (
                  <div>
                    {/* Front Header */}
                    <div
                      className={`px-5 pt-5 pb-14 relative ${
                        cardTheme === 'Horizon'
                          ? 'bg-gradient-to-br from-[#312E81] via-[#4F46E5] to-[#7C3AED] text-white'
                          : cardTheme === 'Slate'
                          ? 'bg-gradient-to-br from-slate-800 to-slate-950 text-white'
                          : 'bg-slate-50 text-slate-900 border-b border-slate-200'
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        {companyLogoUrl ? (
                          <img
                            src={companyLogoUrl}
                            alt={cfg.companyName}
                            className="h-10 w-auto max-w-[130px] rounded-xl object-contain bg-white px-2 py-1 border border-white/30 shrink-0"
                          />
                        ) : (
                          <div
                            className={`w-9 h-9 rounded-xl flex items-center justify-center text-xs font-bold shrink-0 ${
                              cardTheme === 'Paper'
                                ? 'bg-indigo-600 text-white'
                                : 'bg-white/20 text-white'
                            }`}
                          >
                            {(cfg.companyName || 'AL')
                              .split(' ')
                              .map((w) => w[0])
                              .join('')
                              .slice(0, 2)
                              .toUpperCase()}
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="text-sm font-bold leading-tight truncate">{cfg.companyName}</div>
                          <div className="text-[10px] uppercase tracking-widest opacity-80">
                            EMPLOYEE ID CARD
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Overlapping Avatar */}
                    <div className="-mt-11 flex justify-center">
                      {employee.avatarUrl ? (
                        <img
                          src={employee.avatarUrl}
                          alt={employee.fullName}
                          className="w-22 h-22 rounded-full object-cover border-4 border-white shadow-md bg-white"
                        />
                      ) : (
                        <div className="w-22 h-22 rounded-full bg-indigo-50 border-4 border-white shadow-md flex items-center justify-center text-xl font-extrabold text-indigo-600">
                          {empInitials}
                        </div>
                      )}
                    </div>

                    <div className="px-5 pt-3 pb-5 text-center space-y-4">
                      <div>
                        <div className="text-lg font-extrabold">{employee.fullName}</div>
                        <div
                          className={`text-xs font-semibold ${
                            cardTheme === 'Slate' ? 'text-indigo-400' : 'text-indigo-600'
                          }`}
                        >
                          {employee.designation}
                        </div>
                        <div className="text-xs opacity-60">{employee.department}</div>
                      </div>

                      <div className="grid grid-cols-3 gap-2">
                        {[
                          { label: 'ID', val: employee.empCode },
                          { label: 'BLOOD', val: employee.bloodGroup || '—' },
                          { label: 'JOINED', val: formatShortDate(employee.joinDate || '') },
                        ].map((tile) => (
                          <div
                            key={tile.label}
                            className={`rounded-xl py-2 px-1.5 ${
                              cardTheme === 'Slate' ? 'bg-slate-800' : 'bg-slate-100'
                            }`}
                          >
                            <div className="text-[10px] font-semibold opacity-60">{tile.label}</div>
                            <div className="text-xs font-bold mt-0.5 truncate tabular-nums">{tile.val}</div>
                          </div>
                        ))}
                      </div>

                      {/* Crisp Inline SVG Barcode */}
                      <div className="pt-1 flex flex-col items-center">
                        <svg viewBox="0 0 220 44" className="w-48 h-11">
                          {(() => {
                            const bars = buildBarcodePattern(employee.empCode);
                            const total = bars.reduce((s, w) => s + w, 0);
                            const scale = 220 / Math.max(1, total);
                            let x = 0;
                            return bars.map((w, idx) => {
                              const rectX = x;
                              const rectW = Math.max(1.2, w * scale);
                              x += rectW;
                              if (idx % 2 !== 0) return null;
                              return (
                                <rect
                                  key={idx}
                                  x={rectX}
                                  y={0}
                                  width={rectW}
                                  height={40}
                                  fill={cardTheme === 'Slate' ? '#F8FAFC' : '#0F172A'}
                                />
                              );
                            });
                          })()}
                        </svg>
                        <div className="text-[11px] font-mono tracking-[0.22em] opacity-60">
                          {employee.empCode}
                        </div>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="p-6 space-y-4 min-h-[370px] flex flex-col justify-between">
                    <div className="space-y-3">
                      <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-700 pb-3">
                        <span className="text-xs font-bold uppercase tracking-wider opacity-70">
                          Verified Employee Credentials
                        </span>
                        <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-100 text-emerald-700">
                          {employee.status}
                        </span>
                      </div>
                      <div className="space-y-2 text-xs">
                        <div className="flex justify-between">
                          <span className="opacity-60">Assigned Location</span>
                          <span className="font-semibold">
                            {employee.assignedLocationName || cfg.officeName}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="opacity-60">Shift Timings</span>
                          <span className="font-semibold tabular-nums">
                            {shiftStartStr} – {shiftEndStr}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="opacity-60">Work Email</span>
                          <span className="font-semibold truncate max-w-[190px]">{employee.email}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="opacity-60">Mobile / Contact</span>
                          <span className="font-semibold tabular-nums">{employee.phone || '—'}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="opacity-60">Biometric Terminal ID</span>
                          <span className="font-mono font-semibold">{employee.biometricDeviceId}</span>
                        </div>
                      </div>
                    </div>
                    <div className="text-[11px] opacity-60 text-center pt-4 border-t border-slate-200 dark:border-slate-700">
                      This digital ID card is synced directly with {cfg.companyName} HR Registry.
                    </div>
                  </div>
                )}
              </button>

              <p className="text-center text-xs text-slate-400">{t.tapToFlip}</p>

              {/* Theme Switcher */}
              <div className="bg-white dark:bg-slate-900 rounded-2xl p-1.5 border border-slate-100 dark:border-slate-800 grid grid-cols-3 gap-1">
                {(['Horizon', 'Slate', 'Paper'] as IdCardTheme[]).map((theme) => (
                  <button
                    key={theme}
                    type="button"
                    onClick={() => setCardTheme(theme)}
                    className={`py-2 rounded-xl text-xs font-semibold transition-colors ${
                      cardTheme === theme
                        ? 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 shadow-xs'
                        : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                    }`}
                  >
                    {theme}
                  </button>
                ))}
              </div>

              <div className="space-y-2.5">
                <button
                  type="button"
                  onClick={saveIdCardPicture}
                  className="w-full min-h-[48px] rounded-2xl bg-gradient-to-r from-[#4F46E5] to-[#7C3AED] text-white font-semibold text-sm flex items-center justify-center gap-2 shadow-md hover:opacity-95"
                >
                  <Download className="w-4 h-4" />
                  {t.savePicture}
                </button>

                <input
                  ref={avatarInputRef}
                  type="file"
                  accept="image/*"
                  capture="user"
                  onChange={handleTakePhoto}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={uploadingPhoto}
                  onClick={() => avatarInputRef.current?.click()}
                  className="w-full min-h-[48px] rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200 font-semibold text-sm flex items-center justify-center gap-2 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <Camera className="w-4 h-4" />
                  {uploadingPhoto ? 'Uploading photo...' : t.takePhoto}
                </button>
              </div>
            </div>
          )}
          {/* ======================== 8. MODERN MENU HUB ======================== */}
          {tab === 'menu' && (
            <div className="space-y-4">
              {/* Employee & Company Summary Card */}
              <div className="bg-white dark:bg-slate-900 rounded-3xl p-4 border border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  {employee.avatarUrl ? (
                    <img
                      src={employee.avatarUrl}
                      alt={employee.fullName}
                      className="w-12 h-12 rounded-2xl object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                    />
                  ) : (
                    <div className="w-12 h-12 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 flex items-center justify-center text-base font-bold shrink-0">
                      {empInitials}
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="text-sm font-bold truncate">{employee.fullName}</div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      {employee.designation} · {employee.department}
                    </div>
                    <div className="text-[11px] text-slate-400 font-mono truncate mt-0.5">
                      {employee.empCode} · {cfg.companyName}
                    </div>
                  </div>
                </div>
                {companyLogoUrl && (
                  <img
                    src={companyLogoUrl}
                    alt={cfg.companyName}
                    className="h-8 w-auto max-w-[96px] object-contain rounded-lg bg-slate-50 dark:bg-white p-1 border border-slate-200/80 shrink-0"
                  />
                )}
              </div>

              {/* 2x2 Bento Grid for Remaining Pages: Pay, Loans, Claims, ID Card */}
              <div className="space-y-2">
                <div className="text-[11px] font-semibold text-slate-400 px-1">
                  {t.moreServices}
                </div>
                <div className="grid grid-cols-2 gap-3">
                  {secondaryNavItems.map((item) => {
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setTab(item.id)}
                        className="bg-white dark:bg-slate-900 rounded-3xl p-4 border border-slate-200/80 dark:border-slate-800 hover:border-indigo-300 dark:hover:border-indigo-700 active:scale-[0.98] transition-all text-left flex flex-col justify-between min-h-[124px]"
                      >
                        <div className="flex items-center justify-between gap-2 w-full">
                          <div className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${item.tint}`}>
                            <Icon className="w-5 h-5" />
                          </div>
                          <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                        </div>
                        <div className="mt-3">
                          <div className="text-sm font-bold text-slate-900 dark:text-slate-100">
                            {item.label}
                          </div>
                          <div className="text-xs font-bold text-indigo-600 dark:text-indigo-400 tabular-nums truncate mt-0.5">
                            {item.metric}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {item.detail}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Preferences, Security & Account Actions */}
              <div className="space-y-2">
                <div className="text-[11px] font-semibold text-slate-400 px-1">
                  {t.preferencesAndSecurity}
                </div>
                <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200/80 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setNotifOpen(true)}
                    className="w-full min-h-[54px] px-4 flex items-center justify-between gap-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/40"
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center">
                        <Bell className="w-4 h-4" />
                      </div>
                      <div>
                        <div className="text-sm font-semibold">{t.notifications}</div>
                        <div className="text-[11px] text-slate-500">
                          Reminders, password &amp; alert preferences
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 text-xs font-bold tabular-nums text-slate-500">
                      {totalAlertCount > 0 && (
                        <span className="text-rose-600 dark:text-rose-400">{totalAlertCount}</span>
                      )}
                      <ChevronRight className="w-4 h-4 text-slate-400" />
                    </div>
                  </button>

                  {employee.mobilePin && (
                    <button
                      type="button"
                      onClick={() => {
                        if (typeof window !== 'undefined') window.sessionStorage.removeItem(pinStorageKey);
                        setPinUnlocked(false);
                      }}
                      className="w-full min-h-[54px] px-4 flex items-center justify-between gap-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/40"
                    >
                      <div className="flex items-center gap-3">
                        <div className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center">
                          <Lock className="w-4 h-4" />
                        </div>
                        <div>
                          <div className="text-sm font-semibold">Lock Screen</div>
                          <div className="text-[11px] text-slate-500">Require Mobile PIN to reopen</div>
                        </div>
                      </div>
                      <ChevronRight className="w-4 h-4 text-slate-400" />
                    </button>
                  )}

                  <div className="px-4 py-3 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <img
                        src={APP_ICON_URL}
                        alt="PowerSoft360-CRM"
                        className="w-8 h-8 rounded-lg object-contain shrink-0"
                      />
                      <div className="text-xs font-semibold text-slate-600 dark:text-slate-300 truncate">
                        Install Mobile App (PWA)
                      </div>
                    </div>
                    <PWAInstallButton compact variant="indigo" />
                  </div>

                  <button
                    type="button"
                    onClick={onSignOut}
                    className="w-full min-h-[54px] px-4 flex items-center justify-between gap-3 text-left text-rose-600 dark:text-rose-400 hover:bg-rose-50/70 dark:hover:bg-rose-950/30"
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-xl bg-rose-50 dark:bg-rose-950/50 flex items-center justify-center">
                        <LogOut className="w-4 h-4" />
                      </div>
                      <div className="text-sm font-semibold">{t.signOut}</div>
                    </div>
                    <ChevronRight className="w-4 h-4 opacity-60" />
                  </button>
                </div>
              </div>
            </div>
          )}
        </main>

        {/* Fixed 5-Tab Mobile Bottom Navigation Bar (Today, To-Do, Leaves, Days, Menu — ZERO horizontal scroll) */}
        <nav
          aria-label="Mobile app navigation"
          className="md:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200/80 dark:border-slate-800 px-2 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))]"
        >
          <div className="grid grid-cols-5 gap-1 max-w-lg mx-auto">
            {primaryNavItems.map((item) => {
              const Icon = item.icon;
              const active = item.id === 'menu' ? tab === 'menu' || isMenuSubPage : tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`relative min-h-[50px] rounded-2xl flex flex-col items-center justify-center gap-0.5 px-1 py-1 transition-colors ${
                    active
                      ? 'text-indigo-600 dark:text-indigo-400 bg-indigo-50/80 dark:bg-indigo-950/50'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  <Icon className="w-5 h-5 shrink-0" />
                  {item.badge > 0 && (
                    <span className="absolute top-1 right-2.5 min-w-[15px] h-[15px] px-1 rounded-full bg-indigo-600 text-white text-[9px] font-bold flex items-center justify-center tabular-nums">
                      {item.badge > 9 ? '9+' : item.badge}
                    </span>
                  )}
                  <span className="text-[11px] font-semibold leading-tight truncate max-w-full">
                    {item.label}
                  </span>
                </button>
              );
            })}
          </div>
        </nav>
        </div>
      </div>

      {/* ======================== MODALS & DRAWERS ======================== */}

      {/* Notifications Sheet */}
      {notifOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50 backdrop-blur-xs p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-3xl p-5 space-y-4 max-h-[85vh] overflow-y-auto shadow-xl">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h3 className="text-base font-bold">{t.notifications}</h3>
                {totalAlertCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-rose-100 text-rose-700 tabular-nums">
                    {totalAlertCount}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleToggleTodoSoundPref}
                  className="p-2 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
                  title={notifPrefs.soundEnabled ? 'Mute alert chime' : 'Enable alert chime'}
                  aria-label="Toggle notification sound"
                >
                  {notifPrefs.soundEnabled ? (
                    <Volume2 className="w-4 h-4 text-indigo-600" />
                  ) : (
                    <VolumeX className="w-4 h-4" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setNotifOpen(false)}
                  className="p-2 rounded-full bg-slate-100 dark:bg-slate-800"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {browserPushPerm !== 'unsupported' && browserPushPerm !== 'granted' && (
              <button
                type="button"
                onClick={handleEnableMobilePush}
                className="w-full min-h-[42px] px-3.5 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 text-xs font-semibold flex items-center justify-center gap-2"
              >
                <BellRing className="w-4 h-4" />
                Enable Device Push Reminders
              </button>
            )}

            {/* Section 1: Due To-Do Reminders */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  {t.taskRemindersTitle} ({triggeredTodoAlerts.length})
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setNotifOpen(false);
                    setTab('tasks');
                  }}
                  className="text-xs font-semibold text-indigo-600"
                >
                  {t.viewAllTasks}
                </button>
              </div>

              {triggeredTodoAlerts.length === 0 ? (
                <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/50 text-xs text-slate-500">
                  No task reminders due right now.
                </div>
              ) : (
                triggeredTodoAlerts.map((alert) => (
                  <div
                    key={`talert_${alert.todo.id}`}
                    className="p-3 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                          {alert.todo.title}
                        </div>
                        <div className="text-[11px] text-slate-600 dark:text-slate-300 tabular-nums mt-0.5">
                          {alert.todo.taskType && alert.todo.taskType !== 'No type'
                            ? `${alert.todo.taskType} · `
                            : ''}
                          Due {formatShortDate(alert.todo.dueDate)}
                          {alert.todo.dueTime ? ` · ${alert.todo.dueTime}` : ''}
                        </div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold shrink-0 ${
                          alert.isOverdue
                            ? 'bg-rose-100 text-rose-700'
                            : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {alert.isOverdue ? t.overdue : t.dueToday}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={async () => {
                          await toggleTodoStatus(alert.todo, 'Completed');
                          showToast('Task completed.');
                        }}
                        className="min-h-[38px] px-3 rounded-xl bg-emerald-600 text-white text-xs font-semibold"
                      >
                        {t.markDone}
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await snoozeTodoNotification(alert.todo.id, 15);
                          showToast('Snoozed for 15 minutes.');
                        }}
                        className="min-h-[38px] px-3 rounded-xl bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-200 text-xs font-semibold"
                      >
                        {t.snooze15}
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Section 2: HR & Payroll Updates */}
            <div className="space-y-2">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                {t.hrUpdatesTitle}
              </div>
              {notifications.length === 0 ? (
                <div className="py-3 text-center text-xs text-slate-500">
                  All caught up! No new HR updates.
                </div>
              ) : (
                <div className="space-y-2">
                  {notifications.map((n) => (
                    <button
                      key={n.id}
                      type="button"
                      onClick={() => {
                        setNotifOpen(false);
                        setTab(n.kind === 'loan' ? 'loans' : n.kind === 'claim' ? 'claims' : n.kind === 'leave' ? 'leave' : 'pay');
                      }}
                      className="w-full text-left p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60 flex items-start justify-between gap-3 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                    >
                      <div>
                        <div className="text-xs font-bold">{n.title}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5">{n.detail}</div>
                      </div>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-indigo-100 text-indigo-700 shrink-0">
                        {n.badge}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {!isAdminPreview && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setMobilePwdMsg(null);
                  setMobilePwdBusy(true);
                  try {
                    const targetUser =
                      activeUsername ||
                      employee.mobileUsername ||
                      formatDisplayUsername(employee.mobileLoginEmail || employee.email);
                    await changeAppCredentialPassword(targetUser, mobilePwdCur, mobilePwdNew);
                    setMobilePwdCur('');
                    setMobilePwdNew('');
                    setMobilePwdMsg('Password updated successfully.');
                  } catch (err) {
                    setMobilePwdMsg(mapAuthErrorMessage(err));
                  } finally {
                    setMobilePwdBusy(false);
                  }
                }}
                className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2.5"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold flex items-center gap-1.5">
                    <KeyRound className="w-3.5 h-3.5 text-indigo-600" /> Change App Password
                  </span>
                  <span className="text-[10px] font-mono text-slate-500">
                    @{activeUsername || employee.mobileUsername || formatDisplayUsername(employee.mobileLoginEmail || employee.email)}
                  </span>
                </div>
                {mobilePwdMsg && (
                  <div className="text-[11px] px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
                    {mobilePwdMsg}
                  </div>
                )}
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="password"
                    required
                    value={mobilePwdCur}
                    onChange={(e) => setMobilePwdCur(e.target.value)}
                    placeholder="Current password"
                    className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={mobilePwdNew}
                    onChange={(e) => setMobilePwdNew(e.target.value)}
                    placeholder="New password (6+)"
                    className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                </div>
                <button
                  type="submit"
                  disabled={mobilePwdBusy}
                  className="w-full py-2 rounded-xl bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 text-xs font-semibold disabled:opacity-50"
                >
                  {mobilePwdBusy ? 'Updating...' : 'Update Password'}
                </button>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Payslip Detail Modal */}
      {viewingSlip && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50 backdrop-blur-xs p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-3xl p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold">Payslip · {formatPeriodLabel(viewingSlip.period)}</h3>
                <p className="text-xs text-slate-500">
                  {employee.fullName} ({employee.empCode})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setViewingSlip(null)}
                className="p-1.5 rounded-full bg-slate-100 dark:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2 text-xs border-y border-slate-100 dark:border-slate-800 py-3 tabular-nums">
              <div className="flex justify-between">
                <span className="text-slate-500">Base Salary</span>
                <span className="font-semibold">PKR {formatPkrNumber(viewingSlip.baseSalary)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Overtime ({viewingSlip.overtimeHours}h)</span>
                <span className="font-semibold text-emerald-600">
                  + PKR {formatPkrNumber(viewingSlip.overtimePay)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Absence Deduction</span>
                <span className="font-semibold text-rose-600">
                  - PKR {formatPkrNumber(viewingSlip.absenceDeduction)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Loan / Advance Recovery</span>
                <span className="font-semibold text-rose-600">
                  - PKR {formatPkrNumber(viewingSlip.loanDeduction)}
                </span>
              </div>
            </div>

            <div className="flex items-center justify-between text-base font-extrabold tabular-nums">
              <span>Net Salary</span>
              <span className="text-indigo-600">PKR {formatPkrNumber(viewingSlip.netPay)}</span>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setViewingSlip(null)}
                className="min-h-[44px] rounded-2xl border border-slate-200 dark:border-slate-700 text-xs font-semibold"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => downloadPayslipPdf(viewingSlip)}
                className="min-h-[44px] rounded-2xl bg-indigo-600 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
              >
                <Download className="w-4 h-4" /> Download PDF
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Apply for Leave Modal */}
      {leaveModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50 backdrop-blur-xs p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-3xl p-5 space-y-4 max-h-[88vh] overflow-y-auto shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">Apply for Leave</h3>
              <button
                type="button"
                onClick={() => setLeaveModalOpen(false)}
                className="p-1.5 rounded-full bg-slate-100 dark:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleApplyLeave} className="space-y-3 text-sm">
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">Leave Type *</label>
                <select
                  value={selectedLeaveTypeObj?.id || ''}
                  onChange={(e) => setLeaveForm({ ...leaveForm, leaveTypeId: e.target.value, isHalfDay: false })}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  {activeLeaveTypes.map((lt) => (
                    <option key={lt.id} value={lt.id}>
                      {lt.code} — {lt.name} ({lt.isUnlimited ? 'Unlimited' : `${lt.daysPerYear} days/yr`})
                    </option>
                  ))}
                </select>
              </div>

              {leaveTenureWarning && (
                <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-300">
                  {leaveTenureWarning}
                </div>
              )}

              {selectedLeaveTypeObj?.halfDayAllowed && (
                <div className="flex items-center justify-between gap-2 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50">
                  <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer">
                    <input
                      type="checkbox"
                      checked={leaveForm.isHalfDay}
                      onChange={(e) =>
                        setLeaveForm({
                          ...leaveForm,
                          isHalfDay: e.target.checked,
                          endDate: e.target.checked ? leaveForm.startDate : leaveForm.endDate,
                        })
                      }
                    />
                    Half-day leave (0.5 day)
                  </label>
                  {leaveForm.isHalfDay && (
                    <select
                      value={leaveForm.halfDaySession}
                      onChange={(e) =>
                        setLeaveForm({
                          ...leaveForm,
                          halfDaySession: e.target.value as 'First Half' | 'Second Half',
                        })
                      }
                      className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                    >
                      <option value="First Half">First Half</option>
                      <option value="Second Half">Second Half</option>
                    </select>
                  )}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">Start Date *</label>
                  <input
                    type="date"
                    required
                    value={leaveForm.startDate}
                    onChange={(e) =>
                      setLeaveForm({
                        ...leaveForm,
                        startDate: e.target.value,
                        endDate: e.target.value > leaveForm.endDate ? e.target.value : leaveForm.endDate,
                      })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-xs"
                  />
                </div>
                {!leaveForm.isHalfDay && (
                  <div>
                    <label className="block text-xs font-medium text-slate-500 mb-1">End Date *</label>
                    <input
                      type="date"
                      required
                      min={leaveForm.startDate}
                      value={leaveForm.endDate}
                      onChange={(e) => setLeaveForm({ ...leaveForm, endDate: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-xs"
                    />
                  </div>
                )}
              </div>

              <div className="text-xs text-indigo-600 font-semibold">
                Total requested:{' '}
                {leaveForm.isHalfDay ? '0.5' : daysBetweenInclusive(leaveForm.startDate, leaveForm.endDate)} day(s)
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">Reason</label>
                <textarea
                  rows={2}
                  value={leaveForm.reason}
                  onChange={(e) => setLeaveForm({ ...leaveForm, reason: e.target.value })}
                  placeholder="Optional note for HR..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
              </div>

              <button
                type="submit"
                disabled={submittingLeave}
                className="w-full min-h-[46px] rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-sm"
              >
                {submittingLeave ? 'Submitting...' : 'Submit Leave Request'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Request Loan Modal */}
      {loanModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50 backdrop-blur-xs p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-3xl p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">Request Advance / Loan</h3>
              <button
                type="button"
                onClick={() => setLoanModalOpen(false)}
                className="p-1.5 rounded-full bg-slate-100 dark:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleRequestLoan} className="space-y-3 text-sm">
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">Type</label>
                <select
                  value={loanReqForm.loanType}
                  onChange={(e) =>
                    setLoanReqForm({ ...loanReqForm, loanType: e.target.value as EmployeeLoan['loanType'] })
                  }
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                >
                  <option value="Salary Advance">Salary Advance</option>
                  <option value="Personal Loan">Personal Loan</option>
                  <option value="Equipment Loan">Equipment Loan</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">Amount (PKR) *</label>
                  <input
                    type="number"
                    min="100"
                    required
                    value={loanReqForm.principalAmount}
                    onChange={(e) => setLoanReqForm({ ...loanReqForm, principalAmount: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">Monthly Ded. *</label>
                  <input
                    type="number"
                    min="100"
                    required
                    value={loanReqForm.monthlyInstallment}
                    onChange={(e) => setLoanReqForm({ ...loanReqForm, monthlyInstallment: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">Reason</label>
                <input
                  value={loanReqForm.reason}
                  onChange={(e) => setLoanReqForm({ ...loanReqForm, reason: e.target.value })}
                  placeholder="Emergency, medical, travel..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>
              <button
                type="submit"
                disabled={submittingLoan}
                className="w-full min-h-[46px] rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-sm"
              >
                {submittingLoan ? 'Submitting...' : 'Send Loan Request'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* New Expense Claim Modal */}
      {claimModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50 backdrop-blur-xs p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-3xl p-5 space-y-4 max-h-[88vh] overflow-y-auto shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">New Expense Claim</h3>
              <button
                type="button"
                onClick={() => setClaimModalOpen(false)}
                className="p-1.5 rounded-full bg-slate-100 dark:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateClaim} className="space-y-3 text-sm">
              <div className="grid grid-cols-3 gap-2">
                <div className="col-span-2">
                  <label className="block text-xs font-medium text-slate-500 mb-1">Claim Title *</label>
                  <input
                    required
                    value={claimForm.title}
                    onChange={(e) => setClaimForm({ ...claimForm, title: e.target.value })}
                    placeholder="Lahore market visit"
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">Date *</label>
                  <input
                    type="date"
                    required
                    value={claimForm.claimDate}
                    onChange={(e) => setClaimForm({ ...claimForm, claimDate: e.target.value })}
                    className="w-full px-2 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-xs"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-500">Expense Line Items</span>
                  <button
                    type="button"
                    onClick={() =>
                      setClaimForm((f) => ({
                        ...f,
                        lines: [
                          ...f.lines,
                          { id: `ln_${Date.now()}`, category: 'Meals', description: '', amount: 0 },
                        ],
                      }))
                    }
                    className="text-xs font-semibold text-indigo-600 inline-flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add line
                  </button>
                </div>
                {claimForm.lines.map((line, idx) => (
                  <div
                    key={line.id}
                    className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 space-y-2"
                  >
                    <div className="flex items-center gap-2">
                      <select
                        value={line.category}
                        onChange={(e) => {
                          const next = [...claimForm.lines];
                          next[idx] = { ...line, category: e.target.value };
                          setClaimForm({ ...claimForm, lines: next });
                        }}
                        className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                      >
                        <option value="Travel">Travel</option>
                        <option value="Fuel">Fuel</option>
                        <option value="Meals">Meals</option>
                        <option value="Hotel">Hotel</option>
                        <option value="Supplies">Supplies</option>
                        <option value="Other">Other</option>
                      </select>
                      <input
                        type="number"
                        min="1"
                        required
                        placeholder="Amount PKR"
                        value={line.amount || ''}
                        onChange={(e) => {
                          const next = [...claimForm.lines];
                          next[idx] = { ...line, amount: Number(e.target.value) || 0 };
                          setClaimForm({ ...claimForm, lines: next });
                        }}
                        className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-xs"
                      />
                      {claimForm.lines.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            setClaimForm((f) => ({
                              ...f,
                              lines: f.lines.filter((x) => x.id !== line.id),
                            }))
                          }
                          className="p-1.5 text-rose-500"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                    <input
                      placeholder="Short description..."
                      value={line.description}
                      onChange={(e) => {
                        const next = [...claimForm.lines];
                        next[idx] = { ...line, description: e.target.value };
                        setClaimForm({ ...claimForm, lines: next });
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                    />
                  </div>
                ))}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">Receipt Photo (Optional)</label>
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={handleReceiptPick}
                  className="text-xs w-full"
                />
                {claimForm.receiptPhoto && (
                  <img
                    src={claimForm.receiptPhoto}
                    alt="Receipt preview"
                    className="mt-2 h-24 rounded-xl object-cover border border-slate-200"
                  />
                )}
              </div>

              <div className="flex items-center justify-between text-xs font-bold pt-1">
                <span>Total Claim Amount</span>
                <span className="text-indigo-600 tabular-nums">
                  PKR {formatPkrNumber(claimForm.lines.reduce((s, l) => s + (Number(l.amount) || 0), 0))}
                </span>
              </div>

              <button
                type="submit"
                disabled={submittingClaim}
                className="w-full min-h-[46px] rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-sm"
              >
                {submittingClaim ? 'Submitting...' : 'Submit Claim'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Claim Detail Modal */}
      {viewingClaim && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50 backdrop-blur-xs p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-3xl p-5 space-y-4 max-h-[85vh] overflow-y-auto shadow-xl">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold">{viewingClaim.title}</h3>
                <p className="text-xs text-slate-500">
                  {viewingClaim.claimNumber} · {formatShortDate(viewingClaim.claimDate)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setViewingClaim(null)}
                className="p-1.5 rounded-full bg-slate-100 dark:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {viewingClaim.lines.map((l) => (
                <div key={l.id} className="py-2 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold">{l.category}</div>
                    <div className="text-slate-500">{l.description}</div>
                  </div>
                  <div className="font-bold tabular-nums">PKR {formatPkrNumber(l.amount)}</div>
                </div>
              ))}
            </div>
            {viewingClaim.receiptPhoto && (
              <img
                src={viewingClaim.receiptPhoto}
                alt="Claim receipt"
                className="w-full max-h-56 object-contain rounded-2xl border border-slate-200 dark:border-slate-700"
              />
            )}
            <div className="flex items-center justify-between font-bold text-sm pt-2 border-t border-slate-100 dark:border-slate-800">
              <span>Total</span>
              <span className="tabular-nums">PKR {formatPkrNumber(viewingClaim.totalAmount)}</span>
            </div>
          </div>
        </div>
      )}

      {/* New / Edit Self To-Do Modal */}
      {todoModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/50 backdrop-blur-xs p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-3xl p-5 space-y-4 max-h-[88vh] overflow-y-auto shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">
                {editingTodo ? 'Edit Task' : 'New Task'}
              </h3>
              <button
                type="button"
                onClick={() => setTodoModalOpen(false)}
                className="p-1.5 rounded-full bg-slate-100 dark:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveTodoModal} className="space-y-3 text-sm">
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">
                  What needs to be done *
                </label>
                <input
                  type="text"
                  required
                  maxLength={160}
                  value={todoForm.title}
                  onChange={(e) => setTodoForm({ ...todoForm, title: e.target.value })}
                  placeholder="e.g. Follow up client delivery or submit report"
                  className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">Type</label>
                  <select
                    value={todoForm.taskType}
                    onChange={(e) => setTodoForm({ ...todoForm, taskType: e.target.value })}
                    className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  >
                    {availableTaskTypes.map((tp) => (
                      <option key={tp} value={tp}>
                        {tp}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">Priority</label>
                  <select
                    value={todoForm.priority}
                    onChange={(e) =>
                      setTodoForm({ ...todoForm, priority: e.target.value as TodoPriority })
                    }
                    className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  >
                    <option value="Low">Low</option>
                    <option value="Medium">Normal</option>
                    <option value="High">High</option>
                    <option value="Urgent">Urgent</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">Due Date *</label>
                  <input
                    type="date"
                    required
                    value={todoForm.dueDate}
                    onChange={(e) => setTodoForm({ ...todoForm, dueDate: e.target.value })}
                    className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">Time</label>
                  <input
                    type="time"
                    value={todoForm.dueTime}
                    onChange={(e) => setTodoForm({ ...todoForm, dueTime: e.target.value })}
                    className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">Category</label>
                <select
                  value={todoForm.category}
                  onChange={(e) =>
                    setTodoForm({ ...todoForm, category: e.target.value as TodoCategory })
                  }
                  className="w-full min-h-[42px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                >
                  <option value="General">General</option>
                  <option value="HR & Payroll">HR &amp; Payroll</option>
                  <option value="Project">Project</option>
                  <option value="Client Follow-Up">Client Follow-Up</option>
                  <option value="Invoicing">Invoicing</option>
                  <option value="Compliance">Compliance</option>
                </select>
              </div>

              <div className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/50 space-y-2.5">
                <label className="flex items-center justify-between gap-2 text-xs font-semibold cursor-pointer">
                  <span className="flex items-center gap-1.5">
                    <BellRing className="w-4 h-4 text-indigo-600" />
                    {t.notifyMe}
                  </span>
                  <input
                    type="checkbox"
                    checked={todoForm.notifyEnabled}
                    onChange={(e) => setTodoForm({ ...todoForm, notifyEnabled: e.target.checked })}
                    className="w-4 h-4 rounded text-indigo-600"
                  />
                </label>

                {todoForm.notifyEnabled && (
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Remind me</label>
                    <select
                      value={todoForm.notifyBeforeMinutes}
                      onChange={(e) =>
                        setTodoForm({ ...todoForm, notifyBeforeMinutes: Number(e.target.value) })
                      }
                      className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                    >
                      <option value={0}>At due time</option>
                      <option value={15}>15 min before</option>
                      <option value={30}>30 min before</option>
                      <option value={60}>1 hour before</option>
                      <option value={180}>3 hours before</option>
                      <option value={1440}>1 day before</option>
                    </select>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">Notes</label>
                <textarea
                  rows={2}
                  maxLength={1000}
                  value={todoForm.notes}
                  onChange={(e) => setTodoForm({ ...todoForm, notes: e.target.value })}
                  placeholder="Optional details..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
              </div>

              <button
                type="submit"
                disabled={savingTodo}
                className="w-full min-h-[46px] rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-sm disabled:opacity-50"
              >
                {savingTodo ? 'Saving...' : editingTodo ? 'Save Changes' : 'Add Task'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Punch Out Reason Modal (when punching out from Head office) */}
      {punchOutReasonModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-3xl p-5 space-y-4 shadow-xl border border-slate-200/80 dark:border-slate-800">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  {t.punchOutReasonTitle}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {t.punchOutReasonSubtitle} <span className="font-semibold text-indigo-600 dark:text-indigo-400">{cfg.officeName}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setPunchOutReasonModalOpen(false);
                  setPunchOutReasonError('');
                }}
                className="p-1.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500"
                aria-label={t.cancel}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmHeadOfficePunchOut} className="space-y-3 text-sm">
              <div className="flex flex-wrap gap-1.5">
                {[
                  'End of Shift',
                  'Client Visit',
                  'Field / Site Support',
                  'Official Errand',
                  'Personal / Early Leave',
                  'Lunch / Break',
                ].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => {
                      setPunchOutReasonText(preset);
                      setPunchOutReasonError('');
                    }}
                    className={`px-2.5 py-1.5 rounded-xl text-xs font-medium border transition-colors ${
                      punchOutReasonText.trim() === preset
                        ? 'bg-rose-600 text-white border-rose-600'
                        : 'bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">
                  {t.punchOutReasonLabel}
                </label>
                <textarea
                  rows={3}
                  required
                  maxLength={240}
                  autoFocus
                  value={punchOutReasonText}
                  onChange={(e) => {
                    setPunchOutReasonText(e.target.value);
                    if (punchOutReasonError) setPunchOutReasonError('');
                  }}
                  placeholder={t.punchOutReasonPlaceholder}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
                {punchOutReasonError && (
                  <p className="text-xs text-rose-600 mt-1">{punchOutReasonError}</p>
                )}
              </div>

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setPunchOutReasonModalOpen(false);
                    setPunchOutReasonError('');
                  }}
                  className="flex-1 min-h-[46px] rounded-2xl border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold text-sm hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  {t.cancel}
                </button>
                <button
                  type="submit"
                  disabled={submittingPunch}
                  className="flex-[1.6] min-h-[46px] rounded-2xl bg-rose-600 hover:bg-rose-700 text-white font-semibold text-sm disabled:opacity-50 flex items-center justify-center gap-1.5"
                >
                  <LogOut className="w-4 h-4" />
                  {submittingPunch ? 'Recording...' : t.confirmPunchOut}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
