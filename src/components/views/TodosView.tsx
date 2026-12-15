import React, { useMemo, useState } from 'react';
import {
  AlarmClock,
  AlertTriangle,
  Bell,
  BellOff,
  BellRing,
  CalendarClock,
  Check,
  CheckCircle2,
  Circle,
  Clock,
  Edit3,
  ExternalLink,
  ListTodo,
  Mail,
  Plus,
  Search,
  Tag,
  Trash2,
  UserCheck,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  Customer,
  DEFAULT_TODO_TASK_TYPES,
  Employee,
  Invoice,
  ModuleKey,
  ModulePermissions,
  NotificationPrefs,
  Project,
  StaffUser,
  TodoCategory,
  TodoItem,
  TodoPriority,
  TodoStatus,
  formatCurrency,
  todayIso,
} from '../../types/cms';
import {
  deleteTodoItem,
  saveTodoItem,
  sendPaymentReminder,
  snoozeTodoNotification,
  toggleTodoStatus,
} from '../../services/cmsActions';
import {
  InvoiceDueAlert,
  TodoDueAlert,
  dispatchBrowserNotification,
  getBrowserNotificationPermission,
  playAlertChime,
} from '../../services/notifications';

interface TodosViewProps {
  uid: string;
  actorName: string;
  activeUsername: string;
  todos: TodoItem[];
  invoices: Invoice[];
  customers: Customer[];
  projects: Project[];
  employees: Employee[];
  staffUsers: StaffUser[];
  permissions: ModulePermissions;
  invoicingPermissions: ModulePermissions;
  prefs: NotificationPrefs;
  onUpdatePrefs: (next: NotificationPrefs) => void;
  onRequestBrowserPermission: () => Promise<NotificationPermission | 'unsupported'>;
  invoiceDueAlerts: InvoiceDueAlert[];
  triggeredTodoAlerts: TodoDueAlert[];
  onNavigateModule: (mod: ModuleKey) => void;
  onShowAlertBanner: (title: string, message: string, tone?: 'info' | 'warning' | 'danger') => void;
}

type TodoTab = 'open' | 'all' | 'reminders' | 'completed' | 'invoice_due';

const CUSTOM_TYPES_STORAGE_KEY = 'axiomledger_custom_todo_types_v1';

const PRIORITY_ORDER: Record<TodoPriority, number> = {
  Urgent: 0,
  High: 1,
  Medium: 2,
  Low: 3,
};

const CATEGORIES: TodoCategory[] = [
  'General',
  'Invoicing',
  'Project',
  'HR & Payroll',
  'Client Follow-Up',
  'Compliance',
];

const PRIORITIES: { value: TodoPriority; label: string }[] = [
  { value: 'Low', label: 'Low' },
  { value: 'Medium', label: 'Normal' },
  { value: 'High', label: 'High' },
  { value: 'Urgent', label: 'Urgent' },
];

const LEAD_TIME_OPTIONS: { value: number; label: string }[] = [
  { value: 0, label: 'At due time' },
  { value: 15, label: '15 min before' },
  { value: 30, label: '30 min before' },
  { value: 60, label: '1 hour before' },
  { value: 180, label: '3 hours before' },
  { value: 1440, label: '1 day before' },
];

interface AssigneeOption {
  key: string; // 'me' | 'emp:<id>' | 'staff:<id>'
  label: string;
  employeeId?: string;
  employeeCode?: string;
  name: string;
  username?: string;
}

function addDaysYmd(baseYmd: string, offsetDays: number): string {
  const dt = new Date(`${baseYmd}T00:00:00`);
  if (Number.isNaN(dt.getTime())) return baseYmd;
  dt.setDate(dt.getDate() + offsetDays);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatShortDayHeader(ymd: string, offset: number): { top: string; sub: string } {
  const dt = new Date(`${ymd}T00:00:00`);
  const dayNum = dt.getDate();
  const mon = dt.toLocaleString('en-US', { month: 'short' });
  const sub = `${dayNum} ${mon}`;
  if (offset === 0) return { top: 'Today', sub };
  if (offset === 1) return { top: 'Tomorrow', sub };
  const weekday = dt.toLocaleString('en-US', { weekday: 'short' });
  return { top: weekday, sub };
}

function loadCustomTaskTypes(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(CUSTOM_TYPES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
      .map((x) => x.trim().slice(0, 64));
  } catch {
    return [];
  }
}

export const TodosView: React.FC<TodosViewProps> = ({
  uid,
  actorName,
  activeUsername,
  todos,
  invoices,
  customers,
  projects,
  employees,
  staffUsers,
  permissions,
  invoicingPermissions,
  prefs,
  onUpdatePrefs,
  onRequestBrowserPermission,
  invoiceDueAlerts,
  triggeredTodoAlerts,
  onNavigateModule,
  onShowAlertBanner,
}) => {
  const today = todayIso();
  const [activeTab, setActiveTab] = useState<TodoTab>('open');
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedDateFilter, setSelectedDateFilter] = useState<string>('ALL');
  const [typeFilter, setTypeFilter] = useState<string>('ALL');
  const [assigneeFilter, setAssigneeFilter] = useState<string>('ALL'); // 'ALL' | 'MINE' | 'emp:<id>' | 'staff:<id>'
  const [priorityFilter, setPriorityFilter] = useState<'ALL' | TodoPriority>('ALL');

  // Task Types (10 defaults matching ERP reference + optional user custom types)
  const [customTypes, setCustomTypes] = useState<string[]>(() => loadCustomTaskTypes());
  const [typesModalOpen, setTypesModalOpen] = useState(false);
  const [newCustomTypeName, setNewCustomTypeName] = useState('');

  const allTaskTypes = useMemo(() => {
    const base: string[] = [...DEFAULT_TODO_TASK_TYPES];
    for (const ct of customTypes) {
      if (!base.some((b) => b.toLowerCase() === ct.toLowerCase())) {
        base.push(ct);
      }
    }
    return base;
  }, [customTypes]);

  // Unified "For" Employee List + Current User + Staff
  const activeEmployees = useMemo(
    () =>
      employees
        .filter((e) => e.status !== 'Terminated')
        .sort((a, b) => a.fullName.localeCompare(b.fullName)),
    [employees]
  );

  const assigneeOptions = useMemo<AssigneeOption[]>(() => {
    const opts: AssigneeOption[] = [
      {
        key: 'me',
        label: `${actorName} (me)`,
        name: actorName,
        username: activeUsername,
      },
    ];

    for (const emp of activeEmployees) {
      opts.push({
        key: `emp:${emp.id}`,
        label: `${emp.fullName} (${emp.empCode}${emp.designation ? ` · ${emp.designation}` : ''})`,
        employeeId: emp.id,
        employeeCode: emp.empCode,
        name: emp.fullName,
        username: emp.mobileUsername || emp.email,
      });
    }

    for (const st of staffUsers) {
      if (st.status !== 'active') continue;
      if (st.displayName.toLowerCase() === actorName.toLowerCase()) continue;
      if (activeEmployees.some((e) => e.fullName.toLowerCase() === st.displayName.toLowerCase())) {
        continue;
      }
      opts.push({
        key: `staff:${st.id}`,
        label: `${st.displayName} (${st.roleName})`,
        name: st.displayName,
        username: st.username,
      });
    }
    return opts;
  }, [actorName, activeUsername, activeEmployees, staffUsers]);

  // Quick-add bar state
  const [quickTitle, setQuickTitle] = useState('');
  const [quickTaskType, setQuickTaskType] = useState<string>('Call');
  const [quickAssigneeKey, setQuickAssigneeKey] = useState<string>('me');
  const [quickDueDate, setQuickDueDate] = useState(today);
  const [quickDueTime, setQuickDueTime] = useState('15:30');
  const [quickPriority, setQuickPriority] = useState<TodoPriority>('Medium');
  const [quickNotify, setQuickNotify] = useState(true);
  const [quickLeadMins, setQuickLeadMins] = useState(15);
  const [savingQuick, setSavingQuick] = useState(false);

  // Full editor modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingTodo, setEditingTodo] = useState<TodoItem | null>(null);
  const [formTitle, setFormTitle] = useState('');
  const [formTaskType, setFormTaskType] = useState<string>('No type');
  const [formNotes, setFormNotes] = useState('');
  const [formPriority, setFormPriority] = useState<TodoPriority>('Medium');
  const [formCategory, setFormCategory] = useState<TodoCategory>('General');
  const [formStatus, setFormStatus] = useState<TodoStatus>('Pending');
  const [formDueDate, setFormDueDate] = useState(today);
  const [formDueTime, setFormDueTime] = useState('15:00');
  const [formNotifyEnabled, setFormNotifyEnabled] = useState(true);
  const [formNotifyBefore, setFormNotifyBefore] = useState(15);
  const [formAssigneeKey, setFormAssigneeKey] = useState<string>('me');
  const [formLinkedInvoiceId, setFormLinkedInvoiceId] = useState('');
  const [formLinkedCustomerId, setFormLinkedCustomerId] = useState('');
  const [formLinkedProjectId, setFormLinkedProjectId] = useState('');
  const [savingModal, setSavingModal] = useState(false);

  const [invoiceBucketFilter, setInvoiceBucketFilter] = useState<'all' | 'overdue' | 'due_today' | 'upcoming'>('all');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [browserPerm, setBrowserPerm] = useState<NotificationPermission | 'unsupported'>(() =>
    getBrowserNotificationPermission()
  );

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 3500);
  };

  const openInvoices = useMemo(
    () =>
      invoices.filter(
        (inv) => inv.status !== 'Draft' && inv.status !== 'Paid' && inv.balanceDue > 0
      ),
    [invoices]
  );

  const dateStripDays = useMemo(() => {
    const openTodos = todos.filter((t) => t.status !== 'Completed');
    return Array.from({ length: 7 }, (_, idx) => {
      const ymd = addDaysYmd(today, idx);
      const { top, sub } = formatShortDayHeader(ymd, idx);
      const count = openTodos.filter((t) => t.dueDate === ymd).length;
      return { ymd, top, sub, count };
    });
  }, [todos, today]);

  const metrics = useMemo(() => {
    const open = todos.filter((t) => t.status !== 'Completed');
    const dueOrOverdue = open.filter((t) => t.dueDate <= today);
    const remindersOn = open.filter((t) => t.notifyEnabled);
    const activeInvoiceAlerts = invoiceDueAlerts.filter((a) => !a.isDismissedToday);
    return {
      openCount: open.length,
      dueOrOverdueCount: dueOrOverdue.length,
      remindersOnCount: remindersOn.length,
      invoiceDueCount: activeInvoiceAlerts.length,
      overdueInvoiceCount: invoiceDueAlerts.filter((a) => a.bucket === 'overdue').length,
      dueTodayInvoiceCount: invoiceDueAlerts.filter((a) => a.bucket === 'due_today').length,
    };
  }, [todos, today, invoiceDueAlerts]);

  const triggeredTodoIds = useMemo(
    () => new Set(triggeredTodoAlerts.map((a) => a.todo.id)),
    [triggeredTodoAlerts]
  );

  const filteredTodos = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return todos
      .filter((t) => {
        if (activeTab === 'open' && t.status === 'Completed') return false;
        if (activeTab === 'completed' && t.status !== 'Completed') return false;
        if (activeTab === 'reminders' && (t.status === 'Completed' || !t.notifyEnabled)) return false;

        if (selectedDateFilter !== 'ALL' && t.dueDate !== selectedDateFilter) return false;

        if (typeFilter !== 'ALL') {
          const itemType = t.taskType || 'No type';
          if (itemType !== typeFilter) return false;
        }

        if (assigneeFilter === 'MINE') {
          const isMine =
            (t.assignedToUsername && t.assignedToUsername.toLowerCase() === activeUsername.toLowerCase()) ||
            (t.assignedToName && t.assignedToName.toLowerCase() === actorName.toLowerCase());
          if (!isMine) return false;
        } else if (assigneeFilter.startsWith('emp:')) {
          const empId = assigneeFilter.slice(4);
          if (t.assignedEmployeeId !== empId) return false;
        } else if (assigneeFilter.startsWith('staff:')) {
          const stId = assigneeFilter.slice(6);
          const st = staffUsers.find((s) => s.id === stId);
          if (!st || (t.assignedToName || '').toLowerCase() !== st.displayName.toLowerCase()) {
            return false;
          }
        }

        if (priorityFilter !== 'ALL' && t.priority !== priorityFilter) return false;

        if (!q) return true;
        return (
          t.title.toLowerCase().includes(q) ||
          (t.notes || '').toLowerCase().includes(q) ||
          (t.taskType || '').toLowerCase().includes(q) ||
          (t.linkedInvoiceNumber || '').toLowerCase().includes(q) ||
          (t.linkedCustomerName || '').toLowerCase().includes(q) ||
          (t.linkedProjectName || '').toLowerCase().includes(q) ||
          (t.assignedToName || '').toLowerCase().includes(q) ||
          (t.assignedEmployeeCode || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (a.status === 'Completed' && b.status !== 'Completed') return 1;
        if (a.status !== 'Completed' && b.status === 'Completed') return -1;
        const trigA = triggeredTodoIds.has(a.id) ? 0 : 1;
        const trigB = triggeredTodoIds.has(b.id) ? 0 : 1;
        if (trigA !== trigB) return trigA - trigB;
        if (a.dueDate !== b.dueDate) return a.dueDate.localeCompare(b.dueDate);
        return PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority];
      });
  }, [
    todos,
    activeTab,
    selectedDateFilter,
    typeFilter,
    assigneeFilter,
    priorityFilter,
    searchTerm,
    triggeredTodoIds,
    activeUsername,
    actorName,
    staffUsers,
  ]);

  const filteredInvoiceAlerts = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return invoiceDueAlerts.filter((alert) => {
      if (invoiceBucketFilter !== 'all' && alert.bucket !== invoiceBucketFilter) return false;
      if (!q) return true;
      return (
        alert.invoice.invoiceNumber.toLowerCase().includes(q) ||
        alert.invoice.customerName.toLowerCase().includes(q) ||
        alert.label.toLowerCase().includes(q)
      );
    });
  }, [invoiceDueAlerts, invoiceBucketFilter, searchTerm]);

  const resolveAssigneeOption = (key: string): AssigneeOption => {
    return assigneeOptions.find((o) => o.key === key) || assigneeOptions[0];
  };

  const handleAddCustomType = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newCustomTypeName.trim().slice(0, 64);
    if (!clean) return;
    if (allTaskTypes.some((t) => t.toLowerCase() === clean.toLowerCase())) {
      showToast(`Task type "${clean}" already exists.`);
      return;
    }
    const next = [...customTypes, clean];
    setCustomTypes(next);
    window.localStorage.setItem(CUSTOM_TYPES_STORAGE_KEY, JSON.stringify(next));
    setNewCustomTypeName('');
    showToast(`Added task type "${clean}".`);
  };

  const handleRemoveCustomType = (name: string) => {
    const next = customTypes.filter((t) => t !== name);
    setCustomTypes(next);
    window.localStorage.setItem(CUSTOM_TYPES_STORAGE_KEY, JSON.stringify(next));
  };

  const handleQuickAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!permissions.create || !quickTitle.trim()) return;
    const pickedAssignee = resolveAssigneeOption(quickAssigneeKey);
    setSavingQuick(true);
    try {
      await saveTodoItem(uid, {
        title: quickTitle.trim(),
        taskType: quickTaskType || 'No type',
        priority: quickPriority,
        category:
          quickTaskType === 'Payment recovery' || quickTaskType === 'Payment to make' || quickTaskType === 'Cheque'
            ? 'Invoicing'
            : quickTaskType === 'Call' || quickTaskType === 'Visit or meeting' || quickTaskType === 'Follow up'
            ? 'Client Follow-Up'
            : 'General',
        status: 'Pending',
        dueDate: quickDueDate || today,
        dueTime: quickDueTime || '15:30',
        notifyEnabled: quickNotify,
        notifyBeforeMinutes: quickNotify ? quickLeadMins : 0,
        assignedEmployeeId: pickedAssignee.employeeId,
        assignedEmployeeCode: pickedAssignee.employeeCode,
        assignedToName: pickedAssignee.name,
        assignedToUsername: pickedAssignee.username,
        createdByName: actorName,
      });
      setQuickTitle('');
      showToast(
        quickNotify
          ? `Task (${quickTaskType}) saved for ${pickedAssignee.name} with alert.`
          : `Task (${quickTaskType}) added for ${pickedAssignee.name}.`
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to save task.');
    } finally {
      setSavingQuick(false);
    }
  };

  const openCreateModal = () => {
    setEditingTodo(null);
    setFormTitle('');
    setFormTaskType('No type');
    setFormNotes('');
    setFormPriority('Medium');
    setFormCategory('General');
    setFormStatus('Pending');
    setFormDueDate(selectedDateFilter !== 'ALL' ? selectedDateFilter : today);
    setFormDueTime('15:00');
    setFormNotifyEnabled(true);
    setFormNotifyBefore(15);
    setFormAssigneeKey(
      assigneeFilter.startsWith('emp:') || assigneeFilter.startsWith('staff:')
        ? assigneeFilter
        : 'me'
    );
    setFormLinkedInvoiceId('');
    setFormLinkedCustomerId('');
    setFormLinkedProjectId('');
    setModalOpen(true);
  };

  const openEditModal = (t: TodoItem) => {
    setEditingTodo(t);
    setFormTitle(t.title);
    setFormTaskType(t.taskType || 'No type');
    setFormNotes(t.notes || '');
    setFormPriority(t.priority);
    setFormCategory(t.category);
    setFormStatus(t.status);
    setFormDueDate(t.dueDate || today);
    setFormDueTime(t.dueTime || '15:00');
    setFormNotifyEnabled(t.notifyEnabled);
    setFormNotifyBefore(t.notifyBeforeMinutes ?? 15);
    if (t.assignedEmployeeId && assigneeOptions.some((o) => o.key === `emp:${t.assignedEmployeeId}`)) {
      setFormAssigneeKey(`emp:${t.assignedEmployeeId}`);
    } else {
      const matched = assigneeOptions.find(
        (o) => o.name.toLowerCase() === (t.assignedToName || '').toLowerCase()
      );
      setFormAssigneeKey(matched?.key || 'me');
    }
    setFormLinkedInvoiceId(t.linkedInvoiceId || '');
    setFormLinkedCustomerId(t.linkedCustomerId || '');
    setFormLinkedProjectId(t.linkedProjectId || '');
    setModalOpen(true);
  };

  const handleSaveModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formTitle.trim()) return;
    const pickedAssignee = resolveAssigneeOption(formAssigneeKey);
    setSavingModal(true);
    try {
      const inv =
        openInvoices.find((i) => i.id === formLinkedInvoiceId) ||
        invoices.find((i) => i.id === formLinkedInvoiceId);
      const cust = customers.find((c) => c.id === formLinkedCustomerId);
      const proj = projects.find((p) => p.id === formLinkedProjectId);

      const scheduleChanged =
        editingTodo &&
        (editingTodo.dueDate !== formDueDate ||
          (editingTodo.dueTime || '') !== formDueTime ||
          editingTodo.notifyBeforeMinutes !== formNotifyBefore ||
          (!editingTodo.notifyEnabled && formNotifyEnabled));

      await saveTodoItem(uid, {
        id: editingTodo?.id,
        title: formTitle.trim(),
        taskType: formTaskType || 'No type',
        notes: formNotes.trim(),
        priority: formPriority,
        category: formCategory,
        status: formStatus,
        dueDate: formDueDate,
        dueTime: formDueTime,
        notifyEnabled: formNotifyEnabled,
        notifyBeforeMinutes: formNotifyEnabled ? formNotifyBefore : 0,
        assignedEmployeeId: pickedAssignee.employeeId,
        assignedEmployeeCode: pickedAssignee.employeeCode,
        assignedToName: pickedAssignee.name,
        assignedToUsername: pickedAssignee.username,
        linkedInvoiceId: inv?.id,
        linkedInvoiceNumber: inv?.invoiceNumber,
        linkedCustomerId: cust?.id || inv?.customerId,
        linkedCustomerName: cust?.companyName || inv?.customerName,
        linkedProjectId: proj?.id,
        linkedProjectName: proj?.name,
        createdByName: editingTodo?.createdByName || actorName,
        resetNotificationTrigger: Boolean(scheduleChanged),
      });
      setModalOpen(false);
      showToast(editingTodo ? 'Task updated.' : 'Task created.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save task.');
    } finally {
      setSavingModal(false);
    }
  };

  const handleToggleNotifyRow = async (t: TodoItem) => {
    if (!permissions.edit) return;
    setBusyId(t.id);
    try {
      const nextNotify = !t.notifyEnabled;
      await saveTodoItem(uid, {
        id: t.id,
        title: t.title,
        taskType: t.taskType || 'No type',
        notes: t.notes,
        priority: t.priority,
        category: t.category,
        status: t.status,
        dueDate: t.dueDate,
        dueTime: t.dueTime,
        notifyEnabled: nextNotify,
        notifyBeforeMinutes: nextNotify ? t.notifyBeforeMinutes || 15 : 0,
        assignedEmployeeId: t.assignedEmployeeId,
        assignedEmployeeCode: t.assignedEmployeeCode,
        assignedToName: t.assignedToName,
        assignedToUsername: t.assignedToUsername,
        linkedInvoiceId: t.linkedInvoiceId,
        linkedInvoiceNumber: t.linkedInvoiceNumber,
        linkedCustomerId: t.linkedCustomerId,
        linkedCustomerName: t.linkedCustomerName,
        linkedProjectId: t.linkedProjectId,
        linkedProjectName: t.linkedProjectName,
        createdByName: t.createdByName,
        resetNotificationTrigger: nextNotify,
      });
      showToast(
        nextNotify
          ? `Notification enabled for "${t.title}".`
          : `Notification muted for "${t.title}".`
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleSnooze = async (t: TodoItem, mins: number) => {
    setBusyId(t.id);
    try {
      await snoozeTodoNotification(t.id, mins);
      showToast(`Snoozed "${t.title}" for ${mins >= 60 ? `${mins / 60} hr` : `${mins} min`}.`);
    } finally {
      setBusyId(null);
    }
  };

  const handleCreateTaskFromInvoice = async (alert: InvoiceDueAlert) => {
    if (!permissions.create) return;
    const inv = alert.invoice;
    setBusyId(`inv_task_${inv.id}`);
    try {
      await saveTodoItem(uid, {
        title: `Follow up payment: ${inv.invoiceNumber} (${inv.customerName})`,
        taskType: 'Payment recovery',
        notes: `Invoice ${inv.invoiceNumber} · Due ${inv.dueDate} · Outstanding Balance: ${formatCurrency(inv.balanceDue)} (${alert.label}).`,
        priority: alert.bucket === 'overdue' ? 'Urgent' : 'High',
        category: 'Invoicing',
        status: 'Pending',
        dueDate: today,
        dueTime: '10:00',
        notifyEnabled: true,
        notifyBeforeMinutes: 0,
        assignedToName: actorName,
        assignedToUsername: activeUsername,
        linkedInvoiceId: inv.id,
        linkedInvoiceNumber: inv.invoiceNumber,
        linkedCustomerId: inv.customerId,
        linkedCustomerName: inv.customerName,
        linkedProjectId: inv.projectId,
        createdByName: actorName,
      });
      showToast(`Payment recovery To-Do & alert created for ${inv.invoiceNumber}.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not create follow-up task.');
    } finally {
      setBusyId(null);
    }
  };

  const handleSendInvoiceEmailReminder = async (alert: InvoiceDueAlert) => {
    if (!invoicingPermissions.edit) return;
    const inv = alert.invoice;
    setBusyId(`inv_mail_${inv.id}`);
    try {
      const cust = customers.find((c) => c.id === inv.customerId);
      await sendPaymentReminder(uid, inv, cust, 'Manual Dispatch');
      showToast(`Payment reminder logged for ${inv.customerName} (${inv.invoiceNumber}).`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to log reminder.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDismissInvoiceToday = (invoiceId: string) => {
    const nextMap = { ...prefs.dismissedInvoiceDateMap, [invoiceId]: today };
    onUpdatePrefs({ ...prefs, dismissedInvoiceDateMap: nextMap });
  };

  const handleRestoreInvoiceAlert = (invoiceId: string) => {
    const nextMap = { ...prefs.dismissedInvoiceDateMap };
    delete nextMap[invoiceId];
    onUpdatePrefs({ ...prefs, dismissedInvoiceDateMap: nextMap });
  };

  const handleToggleBrowserAlerts = async () => {
    if (prefs.browserPushEnabled) {
      onUpdatePrefs({ ...prefs, browserPushEnabled: false });
      showToast('Browser desktop popups paused. In-app notifications remain active.');
      return;
    }
    const res = await onRequestBrowserPermission();
    setBrowserPerm(res);
    if (res === 'granted') {
      onUpdatePrefs({ ...prefs, browserPushEnabled: true });
      dispatchBrowserNotification(
        'Notifications Enabled',
        'You will receive live To-Do and Invoice due-date desktop alerts.'
      );
      showToast('Browser desktop notifications enabled.');
    } else if (res === 'unsupported') {
      onUpdatePrefs({ ...prefs, browserPushEnabled: false });
      showToast('Desktop popups are unsupported in this preview frame; in-app alerts & chimes remain active.');
    } else {
      onUpdatePrefs({ ...prefs, browserPushEnabled: false });
      showToast('Browser notification permission was blocked. In-app alerts & audio chimes remain active.');
    }
  };

  const handleTestNotification = () => {
    if (prefs.soundEnabled) playAlertChime();
    const dueSummary =
      metrics.invoiceDueCount > 0
        ? `${metrics.invoiceDueCount} due/overdue invoice(s) and ${triggeredTodoAlerts.length} active task alert(s).`
        : `${triggeredTodoAlerts.length} active task alert(s) ready for review.`;
    onShowAlertBanner('Test Notification', dueSummary, 'info');
    if (prefs.browserPushEnabled && browserPerm === 'granted') {
      dispatchBrowserNotification('PowerSoft360-CRM Alert Test', dueSummary, 'test_alert');
    }
  };

  const priorityLabel = (p: TodoPriority) => (p === 'Medium' ? 'Normal' : p);

  const priorityToneClass = (p: TodoPriority) => {
    if (p === 'Urgent') return 'text-rose-700 dark:text-rose-400 font-semibold';
    if (p === 'High') return 'text-amber-700 dark:text-amber-400 font-semibold';
    if (p === 'Medium') return 'text-indigo-700 dark:text-indigo-400 font-medium';
    return 'text-slate-500 dark:text-slate-400';
  };

  return (
    <div className="space-y-6">
      {/* Top Action Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              To-do list
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
              Assign tasks by type &amp; employee with scheduled reminders and invoice due-date alerts.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setTypesModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <Tag className="w-3.5 h-3.5 text-slate-500" />
            Task types
          </button>
          <button
            type="button"
            onClick={handleTestNotification}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <BellRing className="w-3.5 h-3.5 text-indigo-600" />
            Test Alert
          </button>
          {permissions.create && (
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200 whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              New task
            </button>
          )}
        </div>
      </div>

      {toast && (
        <div className="px-4 py-2.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 flex items-center justify-between gap-3">
          <span>{toast}</span>
          <button type="button" onClick={() => setToast(null)} className="text-slate-400 hover:text-slate-600">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* 4-Column Summary & Delivery Controls */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Open Tasks</div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {metrics.openCount}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {metrics.dueOrOverdueCount} due today or overdue
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Task Reminders</div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-indigo-600 dark:text-indigo-400">
            {metrics.remindersOnCount}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {triggeredTodoAlerts.length} triggered now
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Invoice Due Alerts</div>
          <div
            className={`mt-1 text-2xl font-bold font-mono tabular-nums ${
              metrics.overdueInvoiceCount > 0
                ? 'text-rose-600 dark:text-rose-400'
                : 'text-amber-600 dark:text-amber-400'
            }`}
          >
            {metrics.invoiceDueCount}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {metrics.overdueInvoiceCount} overdue · {metrics.dueTodayInvoiceCount} due today
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Notification Delivery</div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleToggleBrowserAlerts}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border whitespace-nowrap ${
                prefs.browserPushEnabled && browserPerm === 'granted'
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <Bell className="w-3.5 h-3.5" />
              {prefs.browserPushEnabled && browserPerm === 'granted' ? 'Desktop On' : 'Desktop Off'}
            </button>
            <button
              type="button"
              onClick={() => onUpdatePrefs({ ...prefs, soundEnabled: !prefs.soundEnabled })}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border whitespace-nowrap ${
                prefs.soundEnabled
                  ? 'border-indigo-300 bg-indigo-50 text-indigo-800 dark:border-indigo-800 dark:bg-indigo-950/40 dark:text-indigo-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400'
              }`}
            >
              {prefs.soundEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
              {prefs.soundEnabled ? 'Sound On' : 'Muted'}
            </button>
          </div>
          <div className="mt-2 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <label htmlFor="inv-lookahead" className="whitespace-nowrap">
              Invoice window:
            </label>
            <select
              id="inv-lookahead"
              value={prefs.invoiceUpcomingDays}
              onChange={(e) =>
                onUpdatePrefs({ ...prefs, invoiceUpcomingDays: Number(e.target.value) })
              }
              className="px-1.5 py-0.5 text-xs border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 font-mono tabular-nums"
            >
              <option value={0}>Due today / overdue only</option>
              <option value={1}>1 day ahead</option>
              <option value={3}>3 days ahead</option>
              <option value={7}>7 days ahead</option>
              <option value={14}>14 days ahead</option>
              <option value={30}>30 days ahead</option>
            </select>
          </div>
        </div>
      </div>

      {/* 7-Day Date Strip (All Open + Today + Tomorrow + Next 5 Days) */}
      {activeTab !== 'invoice_due' && (
        <div className="grid grid-cols-4 sm:grid-cols-8 gap-2">
          <button
            type="button"
            onClick={() => setSelectedDateFilter('ALL')}
            className={`px-3 py-2.5 rounded-xl border text-center transition-colors ${
              selectedDateFilter === 'ALL'
                ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900 dark:border-slate-100'
                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <div className="text-xs font-semibold">All</div>
            <div className="text-sm font-bold font-mono tabular-nums mt-0.5">{metrics.openCount}</div>
            <div className="text-[11px] opacity-75">open</div>
          </button>

          {dateStripDays.map((d) => {
            const active = selectedDateFilter === d.ymd;
            return (
              <button
                key={d.ymd}
                type="button"
                onClick={() => setSelectedDateFilter(active ? 'ALL' : d.ymd)}
                className={`px-3 py-2.5 rounded-xl border text-center transition-colors ${
                  active
                    ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900 dark:border-slate-100'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                <div className="text-xs font-semibold truncate">{d.top}</div>
                <div className="text-sm font-bold font-mono tabular-nums mt-0.5">{d.count}</div>
                <div className="text-[11px] opacity-75 truncate">{d.sub}</div>
              </button>
            );
          })}
        </div>
      )}

      {/* Quick Add Task Bar (matching screenshot bar with Task Type + For Employee + Date + Time + Notify) */}
      {permissions.create && activeTab !== 'invoice_due' && (
        <form
          onSubmit={handleQuickAdd}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-end gap-2.5"
        >
          <div className="flex-1 min-w-[210px]">
            <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
              Add a task
            </label>
            <input
              type="text"
              value={quickTitle}
              onChange={(e) => setQuickTitle(e.target.value)}
              placeholder="Add a task: what needs to be done?"
              maxLength={160}
              className="w-full px-3 py-2 text-sm border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50 dark:bg-slate-950"
            />
          </div>

          <div className="w-36">
            <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
              Type
            </label>
            <select
              value={quickTaskType}
              onChange={(e) => setQuickTaskType(e.target.value)}
              className="w-full px-2.5 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50 dark:bg-slate-950"
            >
              {allTaskTypes.map((tt) => (
                <option key={tt} value={tt}>
                  {tt}
                </option>
              ))}
            </select>
          </div>

          <div className="w-44">
            <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
              For (Employee)
            </label>
            <select
              value={quickAssigneeKey}
              onChange={(e) => setQuickAssigneeKey(e.target.value)}
              className="w-full px-2.5 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50 dark:bg-slate-950"
            >
              {assigneeOptions.map((opt) => (
                <option key={opt.key} value={opt.key}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="w-36">
            <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
              Date
            </label>
            <input
              type="date"
              value={quickDueDate}
              onChange={(e) => setQuickDueDate(e.target.value)}
              className="w-full px-2.5 py-2 text-xs font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50 dark:bg-slate-950"
            />
          </div>

          <div className="w-24">
            <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
              Time
            </label>
            <input
              type="time"
              value={quickDueTime}
              onChange={(e) => setQuickDueTime(e.target.value)}
              className="w-full px-2 py-2 text-xs font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50 dark:bg-slate-950"
            />
          </div>

          <div className="w-24">
            <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1">
              Priority
            </label>
            <select
              value={quickPriority}
              onChange={(e) => setQuickPriority(e.target.value as TodoPriority)}
              className="w-full px-2 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50 dark:bg-slate-950"
            >
              {PRIORITIES.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setQuickNotify((n) => !n)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-medium rounded-lg border whitespace-nowrap ${
                quickNotify
                  ? 'border-indigo-300 bg-indigo-50 text-indigo-700 dark:border-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400'
              }`}
              title="Toggle reminder notification"
            >
              {quickNotify ? <Bell className="w-3.5 h-3.5" /> : <BellOff className="w-3.5 h-3.5" />}
              {quickNotify ? 'Notify' : 'Muted'}
            </button>

            {quickNotify && (
              <select
                value={quickLeadMins}
                onChange={(e) => setQuickLeadMins(Number(e.target.value))}
                aria-label="Reminder timing"
                className="px-2 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50 dark:bg-slate-950"
              >
                {LEAD_TIME_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            )}

            <button
              type="submit"
              disabled={savingQuick || !quickTitle.trim()}
              className="px-4 py-2 text-xs font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200 disabled:opacity-50 whitespace-nowrap"
            >
              {savingQuick ? 'Adding...' : 'Add'}
            </button>
          </div>
        </form>
      )}

      {/* Filter Bar, Tabs & Main Table/List */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/70 rounded-lg">
            {(
              [
                { id: 'open', label: `To do (${metrics.openCount})` },
                { id: 'invoice_due', label: `Invoice Due Alerts (${invoiceDueAlerts.length})` },
                { id: 'reminders', label: `Reminders On (${metrics.remindersOnCount})` },
                { id: 'completed', label: `Done (${todos.length - metrics.openCount})` },
                { id: 'all', label: `All (${todos.length})` },
              ] as { id: TodoTab; label: string }[]
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === tab.id
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {activeTab !== 'invoice_due' ? (
              <>
                <select
                  value={assigneeFilter}
                  onChange={(e) => setAssigneeFilter(e.target.value)}
                  aria-label="Filter by employee"
                  className="px-2.5 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50 dark:bg-slate-950 max-w-[180px]"
                >
                  <option value="ALL">All employees</option>
                  <option value="MINE">My tasks ({actorName})</option>
                  {assigneeOptions
                    .filter((o) => o.key !== 'me')
                    .map((opt) => (
                      <option key={opt.key} value={opt.key}>
                        {opt.label}
                      </option>
                    ))}
                </select>

                <select
                  value={typeFilter}
                  onChange={(e) => setTypeFilter(e.target.value)}
                  aria-label="Filter by task type"
                  className="px-2.5 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50 dark:bg-slate-950"
                >
                  <option value="ALL">All types</option>
                  {allTaskTypes.map((tt) => (
                    <option key={tt} value={tt}>
                      {tt}
                    </option>
                  ))}
                </select>

                <select
                  value={priorityFilter}
                  onChange={(e) => setPriorityFilter(e.target.value as 'ALL' | TodoPriority)}
                  aria-label="Filter by priority"
                  className="px-2.5 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50 dark:bg-slate-950"
                >
                  <option value="ALL">All Priorities</option>
                  {PRIORITIES.map((p) => (
                    <option key={p.value} value={p.value}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </>
            ) : (
              <select
                value={invoiceBucketFilter}
                onChange={(e) =>
                  setInvoiceBucketFilter(
                    e.target.value as 'all' | 'overdue' | 'due_today' | 'upcoming'
                  )
                }
                className="px-2.5 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50 dark:bg-slate-950"
              >
                <option value="all">All Due Statuses</option>
                <option value="overdue">Overdue Only</option>
                <option value="due_today">Due Today</option>
                <option value="upcoming">Upcoming ({prefs.invoiceUpcomingDays}d)</option>
              </select>
            )}

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder={
                  activeTab === 'invoice_due'
                    ? 'Search invoice or customer...'
                    : 'Search tasks, employees, customers...'
                }
                className="pl-8 pr-3 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50 dark:bg-slate-950 w-48 sm:w-56"
              />
            </div>
          </div>
        </div>

        {/* Main Content: Task Rows OR Invoice Due Date Notifications */}
        {activeTab !== 'invoice_due' ? (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {filteredTodos.length === 0 ? (
              <div className="p-10 text-center space-y-3">
                <ListTodo className="w-8 h-8 mx-auto text-slate-300 dark:text-slate-700" />
                <div className="text-sm font-medium text-slate-700 dark:text-slate-300">
                  No matching tasks in this view
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                  Add a quick task above, pick a Task Type and Employee, or create a follow-up from the Invoice Due Alerts tab.
                </p>
                {permissions.create && (
                  <button
                    type="button"
                    onClick={openCreateModal}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    New task
                  </button>
                )}
              </div>
            ) : (
              filteredTodos.map((todo) => {
                const isDone = todo.status === 'Completed';
                const isTriggered = triggeredTodoIds.has(todo.id);
                const isOverdueDate = !isDone && todo.dueDate < today;
                const isDueTodayDate = !isDone && todo.dueDate === today;
                const taskTypeLabel = todo.taskType || 'No type';

                return (
                  <div
                    key={todo.id}
                    className={`px-5 py-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3 transition-colors ${
                      isTriggered
                        ? 'bg-amber-50/45 dark:bg-amber-950/20'
                        : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/30'
                    }`}
                  >
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      <button
                        type="button"
                        disabled={!permissions.edit || busyId === todo.id}
                        onClick={() =>
                          toggleTodoStatus(todo, isDone ? 'Pending' : 'Completed')
                        }
                        className="mt-0.5 text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors shrink-0 disabled:opacity-50"
                        title={isDone ? 'Reopen task' : 'Mark completed'}
                        aria-label={isDone ? 'Reopen task' : 'Mark completed'}
                      >
                        {isDone ? (
                          <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                        ) : (
                          <Circle className="w-5 h-5" />
                        )}
                      </button>

                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`text-sm font-medium ${
                              isDone
                                ? 'line-through text-slate-400 dark:text-slate-500'
                                : 'text-slate-900 dark:text-slate-100'
                            }`}
                          >
                            {todo.title}
                          </span>
                          {isTriggered && (
                            <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700 dark:text-amber-400">
                              <BellRing className="w-3.5 h-3.5" />
                              Alert Active
                            </span>
                          )}
                        </div>

                        {todo.notes && (
                          <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400 line-clamp-2">
                            {todo.notes}
                          </p>
                        )}

                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                          {taskTypeLabel !== 'No type' && (
                            <>
                              <span className="font-medium text-slate-700 dark:text-slate-300">
                                {taskTypeLabel}
                              </span>
                              <span aria-hidden="true">·</span>
                            </>
                          )}
                          <span className={priorityToneClass(todo.priority)}>
                            {priorityLabel(todo.priority)}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span
                            className={`font-mono tabular-nums ${
                              isOverdueDate
                                ? 'text-rose-600 dark:text-rose-400 font-medium'
                                : isDueTodayDate
                                ? 'text-amber-600 dark:text-amber-400 font-medium'
                                : ''
                            }`}
                          >
                            Due {todo.dueDate}
                            {todo.dueTime ? ` ${todo.dueTime}` : ''}
                            {isOverdueDate ? ' (Overdue)' : isDueTodayDate ? ' (Today)' : ''}
                          </span>
                          {todo.assignedToName && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="inline-flex items-center gap-1 text-slate-700 dark:text-slate-300">
                                <UserCheck className="w-3 h-3 text-slate-400" />
                                For: {todo.assignedToName}
                                {todo.assignedEmployeeCode ? ` (${todo.assignedEmployeeCode})` : ''}
                              </span>
                            </>
                          )}
                          {todo.notifyEnabled && !isDone && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="inline-flex items-center gap-1 text-indigo-600 dark:text-indigo-400">
                                <AlarmClock className="w-3 h-3" />
                                {LEAD_TIME_OPTIONS.find((o) => o.value === todo.notifyBeforeMinutes)?.label ||
                                  `${todo.notifyBeforeMinutes}m before`}
                              </span>
                            </>
                          )}
                          {todo.linkedInvoiceNumber && (
                            <>
                              <span aria-hidden="true">·</span>
                              <button
                                type="button"
                                onClick={() => onNavigateModule('invoicing')}
                                className="font-mono text-indigo-600 dark:text-indigo-400 hover:underline"
                              >
                                Invoice {todo.linkedInvoiceNumber}
                              </button>
                            </>
                          )}
                          {todo.linkedCustomerName && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>{todo.linkedCustomerName}</span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Row Controls */}
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0 pl-8 md:pl-0">
                      {!isDone && permissions.edit && (
                        <>
                          <select
                            value={todo.status}
                            disabled={busyId === todo.id}
                            onChange={(e) => toggleTodoStatus(todo, e.target.value as TodoStatus)}
                            aria-label="Task status"
                            className="px-2 py-1 text-xs border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950"
                          >
                            <option value="Pending">Pending</option>
                            <option value="In Progress">In Progress</option>
                            <option value="Completed">Completed</option>
                          </select>

                          {isTriggered && (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                disabled={busyId === todo.id}
                                onClick={() => handleSnooze(todo, 15)}
                                className="px-2 py-1 text-xs border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 rounded-md hover:bg-amber-100 whitespace-nowrap"
                              >
                                Snooze 15m
                              </button>
                              <button
                                type="button"
                                disabled={busyId === todo.id}
                                onClick={() => handleSnooze(todo, 60)}
                                className="px-2 py-1 text-xs border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 rounded-md hover:bg-amber-100 whitespace-nowrap"
                              >
                                +1h
                              </button>
                            </div>
                          )}

                          <button
                            type="button"
                            disabled={busyId === todo.id}
                            onClick={() => handleToggleNotifyRow(todo)}
                            title={todo.notifyEnabled ? 'Mute notification' : 'Enable notification'}
                            aria-label={todo.notifyEnabled ? 'Mute notification' : 'Enable notification'}
                            className={`p-1.5 rounded-md border transition-colors ${
                              todo.notifyEnabled
                                ? 'border-indigo-200 dark:border-indigo-800 text-indigo-600 dark:text-indigo-400 bg-indigo-50/70 dark:bg-indigo-950/30'
                                : 'border-slate-200 dark:border-slate-700 text-slate-400 hover:text-slate-600'
                            }`}
                          >
                            {todo.notifyEnabled ? <Bell className="w-3.5 h-3.5" /> : <BellOff className="w-3.5 h-3.5" />}
                          </button>
                        </>
                      )}

                      {permissions.edit && (
                        <button
                          type="button"
                          onClick={() => openEditModal(todo)}
                          className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
                          title="Edit task"
                          aria-label="Edit task"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                      )}

                      {permissions.delete && (
                        confirmDeleteId === todo.id ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={async () => {
                                await deleteTodoItem(todo.id);
                                setConfirmDeleteId(null);
                                showToast('Task deleted.');
                              }}
                              className="px-2 py-1 text-xs font-medium rounded-md bg-rose-600 text-white hover:bg-rose-700"
                            >
                              Delete
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2 py-1 text-xs rounded-md border border-slate-200 dark:border-slate-700"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(todo.id)}
                            className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-400 hover:text-rose-600"
                            title="Delete task"
                            aria-label="Delete task"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        ) : (
          /* Invoice Due Date Notifications Tab */
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {filteredInvoiceAlerts.length === 0 ? (
              <div className="p-10 text-center space-y-2">
                <CheckCircle2 className="w-8 h-8 mx-auto text-emerald-500" />
                <div className="text-sm font-medium text-slate-700 dark:text-slate-300">
                  No invoice due date alerts in this window
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Issued invoices with open balances due within {prefs.invoiceUpcomingDays} day(s) or overdue appear here automatically.
                </p>
              </div>
            ) : (
              filteredInvoiceAlerts.map((alert) => {
                const inv = alert.invoice;
                const linkedTodoExists = todos.some(
                  (t) => t.linkedInvoiceId === inv.id && t.status !== 'Completed'
                );
                return (
                  <div
                    key={inv.id}
                    className={`px-5 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 ${
                      alert.isDismissedToday ? 'opacity-60' : ''
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {alert.bucket === 'overdue' ? (
                          <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                        ) : (
                          <CalendarClock className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                        )}
                        <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {inv.customerName}
                        </span>
                        <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                          {inv.invoiceNumber}
                        </span>
                        <span
                          className={`text-xs font-semibold ${
                            alert.bucket === 'overdue'
                              ? 'text-rose-600 dark:text-rose-400'
                              : alert.bucket === 'due_today'
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-indigo-600 dark:text-indigo-400'
                          }`}
                        >
                          {alert.label}
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                        <span>Issued {inv.issueDate}</span>
                        <span aria-hidden="true">·</span>
                        <span>Due {inv.dueDate}</span>
                        <span aria-hidden="true">·</span>
                        <span>Status: {inv.status}</span>
                        <span aria-hidden="true">·</span>
                        <span>Email Reminders Sent: {inv.reminderCount || 0}</span>
                        {alert.isDismissedToday && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-sans text-slate-500">Dismissed for today</span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <span className="text-sm font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mr-2">
                        {formatCurrency(inv.balanceDue)}
                      </span>

                      {permissions.create && (
                        <button
                          type="button"
                          disabled={busyId === `inv_task_${inv.id}` || linkedTodoExists}
                          onClick={() => handleCreateTaskFromInvoice(alert)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                        >
                          <Clock className="w-3.5 h-3.5 text-indigo-600" />
                          {linkedTodoExists ? 'Follow-Up Task Active' : 'Create To-Do Alert'}
                        </button>
                      )}

                      {invoicingPermissions.edit && (
                        <button
                          type="button"
                          disabled={busyId === `inv_mail_${inv.id}`}
                          onClick={() => handleSendInvoiceEmailReminder(alert)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                        >
                          <Mail className="w-3.5 h-3.5 text-rose-600" />
                          Log Reminder
                        </button>
                      )}

                      {alert.isDismissedToday ? (
                        <button
                          type="button"
                          onClick={() => handleRestoreInvoiceAlert(inv.id)}
                          className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                        >
                          Restore Alert
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleDismissInvoiceToday(inv.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 whitespace-nowrap"
                        >
                          <Check className="w-3.5 h-3.5" />
                          Acknowledge Today
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => onNavigateModule('invoicing')}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap"
                      >
                        <ExternalLink className="w-3 h-3" />
                        Open Invoice
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>

      {/* Create / Edit Task Modal (Matching New task modal layout: What needs to be done, Type, Priority, Date, Time, For Employee List) */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 overflow-y-auto">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-xl w-full p-6 space-y-4 my-8">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                {editingTodo ? 'Edit task' : 'New task'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveModal} className="space-y-3.5 text-sm">
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">
                  What needs to be done *
                </label>
                <input
                  type="text"
                  required
                  maxLength={160}
                  value={formTitle}
                  onChange={(e) => setFormTitle(e.target.value)}
                  placeholder="e.g. Call Ali Traders about the overdue invoice"
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">Type</label>
                  <select
                    value={formTaskType}
                    onChange={(e) => setFormTaskType(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  >
                    {allTaskTypes.map((tt) => (
                      <option key={tt} value={tt}>
                        {tt}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">Priority</label>
                  <select
                    value={formPriority}
                    onChange={(e) => setFormPriority(e.target.value as TodoPriority)}
                    className="w-full px-3 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  >
                    {PRIORITIES.map((p) => (
                      <option key={p.value} value={p.value}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">Date *</label>
                  <input
                    type="date"
                    required
                    value={formDueDate}
                    onChange={(e) => setFormDueDate(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">Time</label>
                  <input
                    type="time"
                    value={formDueTime}
                    onChange={(e) => setFormDueTime(e.target.value)}
                    className="w-full px-3 py-2 text-xs font-mono border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">
                    For (Employee List)
                  </label>
                  <select
                    value={formAssigneeKey}
                    onChange={(e) => setFormAssigneeKey(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  >
                    {assigneeOptions.map((opt) => (
                      <option key={opt.key} value={opt.key}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs font-medium text-slate-500 mb-1">Category</label>
                    <select
                      value={formCategory}
                      onChange={(e) => setFormCategory(e.target.value as TodoCategory)}
                      className="w-full px-2.5 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                    >
                      {CATEGORIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-500 mb-1">Status</label>
                    <select
                      value={formStatus}
                      onChange={(e) => setFormStatus(e.target.value as TodoStatus)}
                      className="w-full px-2.5 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                    >
                      <option value="Pending">Pending</option>
                      <option value="In Progress">In Progress</option>
                      <option value="Completed">Completed</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Notification Configuration */}
              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                <label className="inline-flex items-center gap-2 cursor-pointer text-xs font-medium text-slate-800 dark:text-slate-200">
                  <input
                    type="checkbox"
                    checked={formNotifyEnabled}
                    onChange={(e) => setFormNotifyEnabled(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  Enable Notification Reminder
                </label>

                {formNotifyEnabled && (
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-slate-500">Alert timing:</span>
                    <select
                      value={formNotifyBefore}
                      onChange={(e) => setFormNotifyBefore(Number(e.target.value))}
                      className="px-2.5 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-900"
                    >
                      {LEAD_TIME_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">
                    Customer (Optional)
                  </label>
                  <select
                    value={formLinkedCustomerId}
                    onChange={(e) => setFormLinkedCustomerId(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  >
                    <option value="">None</option>
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.companyName}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">
                    Invoice (Optional)
                  </label>
                  <select
                    value={formLinkedInvoiceId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setFormLinkedInvoiceId(nextId);
                      const matched = invoices.find((i) => i.id === nextId);
                      if (matched) {
                        setFormLinkedCustomerId(matched.customerId);
                        if (matched.projectId) setFormLinkedProjectId(matched.projectId);
                      }
                    }}
                    className="w-full px-2.5 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  >
                    <option value="">None</option>
                    {openInvoices.map((inv) => (
                      <option key={inv.id} value={inv.id}>
                        {inv.invoiceNumber} · {inv.customerName}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-500 mb-1">
                    Project (Optional)
                  </label>
                  <select
                    value={formLinkedProjectId}
                    onChange={(e) => setFormLinkedProjectId(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  >
                    <option value="">None</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">
                  Notes / Details
                </label>
                <textarea
                  rows={2}
                  maxLength={1000}
                  value={formNotes}
                  onChange={(e) => setFormNotes(e.target.value)}
                  placeholder="Optional instructions, follow-up notes, or details"
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 text-xs"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingModal || !formTitle.trim()}
                  className="px-4 py-2 text-xs font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 disabled:opacity-50"
                >
                  {savingModal ? 'Saving...' : editingTodo ? 'Save changes' : 'Add task'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Task Types Manager Modal */}
      {typesModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Task types
              </h3>
              <button
                type="button"
                onClick={() => setTypesModalOpen(false)}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleAddCustomType} className="flex items-center gap-2">
              <input
                type="text"
                maxLength={64}
                value={newCustomTypeName}
                onChange={(e) => setNewCustomTypeName(e.target.value)}
                placeholder="Add custom task type..."
                className="flex-1 px-3 py-2 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50 dark:bg-slate-950"
              />
              <button
                type="submit"
                disabled={!newCustomTypeName.trim()}
                className="px-3.5 py-2 text-xs font-medium rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 disabled:opacity-50"
              >
                Add
              </button>
            </form>

            <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-64 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-lg">
              {allTaskTypes.map((tt) => {
                const isBuiltIn = (DEFAULT_TODO_TASK_TYPES as readonly string[]).includes(tt);
                return (
                  <div key={tt} className="px-3 py-2 flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-800 dark:text-slate-200">{tt}</span>
                    {isBuiltIn ? (
                      <span className="text-[11px] text-slate-400">Standard</span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleRemoveCustomType(tt)}
                        className="text-rose-600 hover:underline text-[11px]"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setTypesModalOpen(false)}
                className="px-4 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
