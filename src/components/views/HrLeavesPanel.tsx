import React, { useMemo, useState } from 'react';
import {
  CalendarCheck,
  Check,
  HelpCircle,
  Pencil,
  Plus,
  Search,
  Sparkles,
  UserCheck,
  X,
} from 'lucide-react';
import {
  Employee,
  EmployeeLeave,
  LeaveAssignment,
  LeaveType,
  ModulePermissions,
  todayIso,
} from '../../types/cms';
import {
  assignAllActiveLeavesToEmployees,
  assignLeaveQuota,
  loadPakistanDefaultLeaveTypes,
  recordEmployeeLeave,
  saveLeaveType,
  updateEmployeeLeaveStatus,
} from '../../services/cmsActions';

interface HrLeavesPanelProps {
  mode: 'leave_setup' | 'leave_tracker';
  uid: string;
  actorName: string;
  permissions: ModulePermissions;
  employees: Employee[];
  leaveTypes: LeaveType[];
  leaveAssignments: LeaveAssignment[];
  employeeLeaves: EmployeeLeave[];
  onNotice: (msg: string) => void;
  onNavigateTab?: (tab: 'leave_types' | 'leaves') => void;
}

function monthsOfServiceFromJoinDate(joinDate?: string): number {
  if (!joinDate) return 0;
  const start = new Date(`${joinDate}T00:00:00`);
  if (Number.isNaN(start.getTime())) return 0;
  const now = new Date();
  const months =
    (now.getFullYear() - start.getFullYear()) * 12 + (now.getMonth() - start.getMonth());
  const adjust = now.getDate() < start.getDate() ? -1 : 0;
  return Math.max(0, months + adjust);
}

function inclusiveDaysBetween(startDate: string, endDate: string): number {
  if (!startDate || !endDate) return 1;
  const s = new Date(`${startDate}T00:00:00`);
  const e = new Date(`${endDate}T00:00:00`);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime()) || e < s) return 1;
  const diff = Math.round((e.getTime() - s.getTime()) / (1000 * 60 * 60 * 24));
  return Math.max(1, diff + 1);
}

export const HrLeavesPanel: React.FC<HrLeavesPanelProps> = ({
  mode,
  uid,
  actorName,
  permissions,
  employees,
  leaveTypes,
  leaveAssignments,
  employeeLeaves,
  onNotice,
  onNavigateTab,
}) => {
  const currentYear = new Date().getFullYear();

  // Setup state
  const [showPakistanHelp, setShowPakistanHelp] = useState(false);
  const [busyDefaults, setBusyDefaults] = useState(false);
  const [leaveTypeModal, setLeaveTypeModal] = useState(false);
  const [editingLeaveType, setEditingLeaveType] = useState<LeaveType | null>(null);
  const [ltForm, setLtForm] = useState({
    code: '',
    name: '',
    daysPerYear: '10',
    isUnlimited: false,
    isPaid: true,
    carryForwardMax: '0',
    afterMonthsOfService: '0',
    encashable: false,
    halfDayAllowed: true,
    status: 'Active' as LeaveType['status'],
  });
  const [savingLt, setSavingLt] = useState(false);

  // Tracker state
  const [selectedYear, setSelectedYear] = useState<number>(currentYear);
  const [trackerView, setTrackerView] = useState<'balances' | 'history'>('balances');
  const [employeeFilterId, setEmployeeFilterId] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [busyBulkAssign, setBusyBulkAssign] = useState(false);

  // Assign Quota modal
  const [quotaModal, setQuotaModal] = useState(false);
  const [quotaForm, setQuotaForm] = useState({
    employeeId: employees[0]?.id || '',
    leaveTypeId: leaveTypes[0]?.id || '',
    year: String(currentYear),
    allocatedDays: '10',
    carryForwardDays: '0',
    status: 'Active' as LeaveAssignment['status'],
    notes: '',
  });
  const [savingQuota, setSavingQuota] = useState(false);

  // Record / Apply Leave modal
  const [leaveModal, setLeaveModal] = useState(false);
  const [leaveForm, setLeaveForm] = useState({
    employeeId: employees[0]?.id || '',
    leaveTypeId: leaveTypes[0]?.id || '',
    startDate: todayIso(),
    endDate: todayIso(),
    isHalfDay: false,
    halfDaySession: 'First Half' as 'First Half' | 'Second Half',
    daysCount: '1',
    reason: '',
    status: (permissions.approve ? 'Approved' : 'Pending') as EmployeeLeave['status'],
  });
  const [savingLeave, setSavingLeave] = useState(false);

  const sortedLeaveTypes = useMemo(() => {
    const order: Record<string, number> = { CL: 1, SL: 2, AL: 3, UL: 4 };
    return [...leaveTypes].sort((a, b) => {
      const oa = order[a.code.toUpperCase()] ?? 99;
      const ob = order[b.code.toUpperCase()] ?? 99;
      if (oa !== ob) return oa - ob;
      return a.code.localeCompare(b.code);
    });
  }, [leaveTypes]);

  const activeLeaveTypes = useMemo(
    () => sortedLeaveTypes.filter((lt) => lt.status === 'Active'),
    [sortedLeaveTypes]
  );

  const handleLoadPakistanDefaults = async () => {
    if (!permissions.create && !permissions.edit) return;
    setBusyDefaults(true);
    try {
      const count = await loadPakistanDefaultLeaveTypes(uid, leaveTypes);
      onNotice(
        `Loaded ${count} Pakistan local labour law leave type(s): CL (10d), SL (8d), AL (14d), UL (No limit).`
      );
    } finally {
      setBusyDefaults(false);
    }
  };

  const openNewLeaveTypeModal = () => {
    setEditingLeaveType(null);
    setLtForm({
      code: '',
      name: '',
      daysPerYear: '10',
      isUnlimited: false,
      isPaid: true,
      carryForwardMax: '0',
      afterMonthsOfService: '0',
      encashable: false,
      halfDayAllowed: true,
      status: 'Active',
    });
    setLeaveTypeModal(true);
  };

  const openEditLeaveTypeModal = (lt: LeaveType) => {
    setEditingLeaveType(lt);
    setLtForm({
      code: lt.code,
      name: lt.name,
      daysPerYear: String(lt.daysPerYear ?? 0),
      isUnlimited: Boolean(lt.isUnlimited),
      isPaid: Boolean(lt.isPaid),
      carryForwardMax: String(lt.carryForwardMax ?? 0),
      afterMonthsOfService: String(lt.afterMonthsOfService ?? 0),
      encashable: Boolean(lt.encashable),
      halfDayAllowed: Boolean(lt.halfDayAllowed),
      status: lt.status || 'Active',
    });
    setLeaveTypeModal(true);
  };

  const handleSaveLeaveType = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ltForm.code.trim() || !ltForm.name.trim()) return;
    setSavingLt(true);
    try {
      await saveLeaveType(uid, {
        id: editingLeaveType?.id,
        code: ltForm.code.trim().toUpperCase(),
        name: ltForm.name.trim(),
        daysPerYear: ltForm.isUnlimited ? 0 : Number(ltForm.daysPerYear) || 0,
        isUnlimited: ltForm.isUnlimited,
        isPaid: ltForm.isPaid,
        carryForwardMax: Number(ltForm.carryForwardMax) || 0,
        afterMonthsOfService: Number(ltForm.afterMonthsOfService) || 0,
        encashable: ltForm.encashable,
        halfDayAllowed: ltForm.halfDayAllowed,
        isPakistanDefault: editingLeaveType?.isPakistanDefault ?? false,
        status: ltForm.status,
      });
      setLeaveTypeModal(false);
      onNotice(
        editingLeaveType
          ? `Updated leave type ${ltForm.code.toUpperCase()} (${ltForm.name.trim()}).`
          : `Created leave type ${ltForm.code.toUpperCase()} (${ltForm.name.trim()}).`
      );
    } finally {
      setSavingLt(false);
    }
  };

  // Quota helpers
  const openAssignQuotaModal = (preset?: {
    employeeId?: string;
    leaveTypeId?: string;
    assignment?: LeaveAssignment;
  }) => {
    const empId = preset?.employeeId || employees[0]?.id || '';
    const ltId = preset?.leaveTypeId || activeLeaveTypes[0]?.id || leaveTypes[0]?.id || '';
    const lt = leaveTypes.find((x) => x.id === ltId);
    const existing =
      preset?.assignment ||
      leaveAssignments.find(
        (a) => a.employeeId === empId && a.leaveTypeId === ltId && a.year === selectedYear
      );

    setQuotaForm({
      employeeId: empId,
      leaveTypeId: ltId,
      year: String(selectedYear),
      allocatedDays: String(existing ? existing.allocatedDays : lt?.daysPerYear ?? 0),
      carryForwardDays: String(existing ? existing.carryForwardDays : 0),
      status: existing?.status || 'Active',
      notes: existing?.notes || '',
    });
    setQuotaModal(true);
  };

  const handleQuotaTypeOrEmployeeChange = (nextEmpId: string, nextLtId: string, nextYear: number) => {
    const lt = leaveTypes.find((x) => x.id === nextLtId);
    const existing = leaveAssignments.find(
      (a) => a.employeeId === nextEmpId && a.leaveTypeId === nextLtId && a.year === nextYear
    );
    setQuotaForm({
      employeeId: nextEmpId,
      leaveTypeId: nextLtId,
      year: String(nextYear),
      allocatedDays: String(existing ? existing.allocatedDays : lt?.daysPerYear ?? 0),
      carryForwardDays: String(existing ? existing.carryForwardDays : 0),
      status: existing?.status || 'Active',
      notes: existing?.notes || '',
    });
  };

  const handleSaveQuota = async (e: React.FormEvent) => {
    e.preventDefault();
    const emp = employees.find((x) => x.id === quotaForm.employeeId);
    const lt = leaveTypes.find((x) => x.id === quotaForm.leaveTypeId);
    if (!emp || !lt) return;
    setSavingQuota(true);
    try {
      await assignLeaveQuota(uid, {
        employee: emp,
        leaveType: lt,
        year: Number(quotaForm.year) || selectedYear,
        allocatedDays: Number(quotaForm.allocatedDays) || 0,
        carryForwardDays: Number(quotaForm.carryForwardDays) || 0,
        status: quotaForm.status,
        notes: quotaForm.notes,
        existingAssignments: leaveAssignments,
      });
      setQuotaModal(false);
      onNotice(
        `Assigned ${lt.code} (${lt.isUnlimited ? 'No limit' : `${quotaForm.allocatedDays} days`}) quota to ${emp.fullName} for ${quotaForm.year}.`
      );
    } finally {
      setSavingQuota(false);
    }
  };

  const handleAssignAllActiveEmployees = async () => {
    if (!permissions.create) return;
    if (activeLeaveTypes.length === 0) {
      onNotice('Load Pakistan defaults or create at least one Active leave type first.');
      return;
    }
    setBusyBulkAssign(true);
    try {
      const created = await assignAllActiveLeavesToEmployees(
        uid,
        employees,
        leaveTypes,
        leaveAssignments,
        selectedYear
      );
      if (created === 0) {
        onNotice(`All active employees already have leave quotas assigned for ${selectedYear}.`);
      } else {
        onNotice(
          `Assigned ${created} leave quota allocation(s) across active employees for ${selectedYear}.`
        );
      }
    } finally {
      setBusyBulkAssign(false);
    }
  };

  // Leave record helpers
  const openRecordLeaveModal = (preset?: { employeeId?: string; leaveTypeId?: string }) => {
    const empId = preset?.employeeId || (employeeFilterId !== 'ALL' ? employeeFilterId : employees[0]?.id || '');
    const ltId = preset?.leaveTypeId || activeLeaveTypes[0]?.id || leaveTypes[0]?.id || '';
    const lt = leaveTypes.find((x) => x.id === ltId);
    const today = todayIso();
    setLeaveForm({
      employeeId: empId,
      leaveTypeId: ltId,
      startDate: today,
      endDate: today,
      isHalfDay: false,
      halfDaySession: 'First Half',
      daysCount: '1',
      reason: '',
      status: permissions.approve ? 'Approved' : 'Pending',
    });
    if (lt && !lt.halfDayAllowed) {
      // ensure half day off
    }
    setLeaveModal(true);
  };

  const handleRecordLeaveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const emp = employees.find((x) => x.id === leaveForm.employeeId);
    const lt = leaveTypes.find((x) => x.id === leaveForm.leaveTypeId);
    if (!emp || !lt) return;
    setSavingLeave(true);
    try {
      const isHalf = lt.halfDayAllowed && leaveForm.isHalfDay;
      await recordEmployeeLeave(uid, {
        employee: emp,
        leaveType: lt,
        startDate: leaveForm.startDate,
        endDate: isHalf ? leaveForm.startDate : leaveForm.endDate,
        isHalfDay: isHalf,
        halfDaySession: isHalf ? leaveForm.halfDaySession : undefined,
        daysCount: isHalf ? 0.5 : Number(leaveForm.daysCount) || 1,
        reason: leaveForm.reason,
        status: leaveForm.status,
        approvedBy: leaveForm.status === 'Approved' ? actorName : undefined,
      });
      setLeaveModal(false);
      onNotice(
        `Recorded ${isHalf ? '0.5 day' : `${leaveForm.daysCount} day(s)`} ${lt.code} (${lt.name}) for ${emp.fullName}.`
      );
    } finally {
      setSavingLeave(false);
    }
  };

  // Computed balance matrix rows
  const balanceRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const yearAssignments = leaveAssignments.filter((a) => a.year === selectedYear);

    return yearAssignments
      .filter((a) => {
        if (employeeFilterId !== 'ALL' && a.employeeId !== employeeFilterId) return false;
        if (q) {
          const hay = `${a.employeeName} ${a.leaveCode} ${a.leaveName}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .map((a) => {
        const emp = employees.find((e) => e.id === a.employeeId);
        const lt = leaveTypes.find((t) => t.id === a.leaveTypeId);
        const tenureMonths = monthsOfServiceFromJoinDate(emp?.joinDate);
        const requiredMonths = lt?.afterMonthsOfService ?? 0;
        const isEligible = tenureMonths >= requiredMonths;

        const matchingLeaves = employeeLeaves.filter(
          (lv) =>
            lv.employeeId === a.employeeId &&
            lv.leaveTypeId === a.leaveTypeId &&
            lv.year === selectedYear
        );
        const approvedDays = matchingLeaves
          .filter((lv) => lv.status === 'Approved')
          .reduce((sum, lv) => sum + (Number(lv.daysCount) || 0), 0);
        const pendingDays = matchingLeaves
          .filter((lv) => lv.status === 'Pending')
          .reduce((sum, lv) => sum + (Number(lv.daysCount) || 0), 0);

        const totalEntitled = a.isUnlimited
          ? null
          : (Number(a.allocatedDays) || 0) + (Number(a.carryForwardDays) || 0);
        const remaining =
          totalEntitled === null ? null : Math.round((totalEntitled - approvedDays) * 10) / 10;

        return {
          assignment: a,
          employee: emp,
          leaveType: lt,
          tenureMonths,
          requiredMonths,
          isEligible,
          totalEntitled,
          approvedDays,
          pendingDays,
          remaining,
        };
      })
      .sort((x, y) => {
        const cmp = x.assignment.employeeName.localeCompare(y.assignment.employeeName);
        if (cmp !== 0) return cmp;
        const order: Record<string, number> = { CL: 1, SL: 2, AL: 3, UL: 4 };
        return (order[x.assignment.leaveCode] ?? 99) - (order[y.assignment.leaveCode] ?? 99);
      });
  }, [leaveAssignments, employeeLeaves, employees, leaveTypes, selectedYear, employeeFilterId, searchQuery]);

  const filteredLeaves = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return employeeLeaves
      .filter((lv) => {
        if (lv.year !== selectedYear) return false;
        if (employeeFilterId !== 'ALL' && lv.employeeId !== employeeFilterId) return false;
        if (statusFilter !== 'ALL' && lv.status !== statusFilter) return false;
        if (q) {
          const hay = `${lv.employeeName} ${lv.leaveCode} ${lv.leaveName} ${lv.reason || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => (b.startDate || '').localeCompare(a.startDate || ''));
  }, [employeeLeaves, selectedYear, employeeFilterId, statusFilter, searchQuery]);

  const trackerSummary = useMemo(() => {
    const yearLeaves = employeeLeaves.filter((l) => l.year === selectedYear);
    const approvedDays = yearLeaves
      .filter((l) => l.status === 'Approved')
      .reduce((s, l) => s + (Number(l.daysCount) || 0), 0);
    const pendingCount = yearLeaves.filter((l) => l.status === 'Pending').length;
    const assignedEmployees = new Set(
      leaveAssignments.filter((a) => a.year === selectedYear).map((a) => a.employeeId)
    ).size;
    return {
      activeTypesCount: activeLeaveTypes.length,
      assignedEmployees,
      approvedDays,
      pendingCount,
    };
  }, [employeeLeaves, leaveAssignments, activeLeaveTypes, selectedYear]);

  // Modal live context for Record Leave
  const selectedModalLeaveType = leaveTypes.find((t) => t.id === leaveForm.leaveTypeId) || null;
  const selectedModalEmployee = employees.find((e) => e.id === leaveForm.employeeId) || null;
  const selectedModalYear = parseInt(leaveForm.startDate.slice(0, 4), 10) || selectedYear;
  const selectedModalAssignment = leaveAssignments.find(
    (a) =>
      a.employeeId === leaveForm.employeeId &&
      a.leaveTypeId === leaveForm.leaveTypeId &&
      a.year === selectedModalYear
  );
  const selectedModalApprovedUsed = employeeLeaves
    .filter(
      (l) =>
        l.employeeId === leaveForm.employeeId &&
        l.leaveTypeId === leaveForm.leaveTypeId &&
        l.year === selectedModalYear &&
        l.status === 'Approved'
    )
    .reduce((s, l) => s + (Number(l.daysCount) || 0), 0);
  const selectedModalRemaining =
    selectedModalAssignment && !selectedModalAssignment.isUnlimited
      ? selectedModalAssignment.allocatedDays +
        selectedModalAssignment.carryForwardDays -
        selectedModalApprovedUsed
      : null;
  const selectedModalEmpTenure = monthsOfServiceFromJoinDate(selectedModalEmployee?.joinDate);

  // ======================================================
  // MODE 1: HR › Configuration › Leave types (Screenshot UI)
  // ======================================================
  if (mode === 'leave_setup') {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="relative flex items-center gap-2.5">
            <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              Leave types
            </h2>
            <button
              type="button"
              onClick={() => setShowPakistanHelp((v) => !v)}
              onMouseEnter={() => setShowPakistanHelp(true)}
              onMouseLeave={() => setShowPakistanHelp(false)}
              className="w-5 h-5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 inline-flex items-center justify-center transition-colors"
              aria-label="Pakistan labour law leave rules info"
            >
              <HelpCircle className="w-3.5 h-3.5" />
            </button>
            <span className="text-sm font-medium text-slate-500 dark:text-slate-400 tabular-nums">
              {sortedLeaveTypes.length}
            </span>

            {showPakistanHelp && (
              <div className="absolute left-0 top-9 z-30 w-96 p-4 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-lg text-xs text-slate-600 dark:text-slate-300 space-y-1.5">
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  Pakistan Local Labour Law Defaults
                </div>
                <p>
                  Configured per West Pakistan Shops &amp; Establishments Ordinance 1969 &amp;
                  Industrial &amp; Commercial Employment (Standing Orders) Ordinance:
                </p>
                <ul className="list-disc pl-4 space-y-0.5">
                  <li>CL — Casual leave: 10 paid days/yr, half-day allowed</li>
                  <li>SL — Sick leave: 8 paid days/yr, half-day allowed</li>
                  <li>
                    AL — Annual leave: 14 paid days/yr after 12 months service, carry forward up to
                    14 days, encashable
                  </li>
                  <li>UL — Unpaid leave: No limit, unpaid, half-day allowed</li>
                </ul>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {(permissions.create || permissions.edit) && (
              <button
                type="button"
                disabled={busyDefaults}
                onClick={handleLoadPakistanDefaults}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                <Sparkles className="w-3.5 h-3.5 text-slate-500" />
                {busyDefaults ? 'Loading...' : 'Load Pakistan defaults'}
              </button>
            )}
            {permissions.create && (
              <button
                type="button"
                onClick={openNewLeaveTypeModal}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200 whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" /> New leave type
              </button>
            )}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          {sortedLeaveTypes.length === 0 ? (
            <div className="p-12 text-center space-y-4">
              <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                No leave types configured yet
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                Click <span className="font-semibold">Load Pakistan defaults</span> to provision
                Casual leave (CL), Sick leave (SL), Annual leave (AL), and Unpaid leave (UL) per
                Pakistan employment law, or add a custom leave type.
              </p>
              <div className="flex items-center justify-center gap-3">
                <button
                  type="button"
                  disabled={busyDefaults}
                  onClick={handleLoadPakistanDefaults}
                  className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  Load Pakistan defaults
                </button>
                {permissions.create && (
                  <button
                    type="button"
                    onClick={openNewLeaveTypeModal}
                    className="px-4 py-2 text-xs font-medium rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap"
                  >
                    + New leave type
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-300 bg-slate-50/80 dark:bg-slate-950/60">
                    <th className="py-3 px-5">Code</th>
                    <th className="py-3 px-4">Name</th>
                    <th className="py-3 px-4">Days a year</th>
                    <th className="py-3 px-4">Paid</th>
                    <th className="py-3 px-4">Carry forward up to</th>
                    <th className="py-3 px-4">After months of service</th>
                    <th className="py-3 px-4">Encashable</th>
                    <th className="py-3 px-4">Half day allowed</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                  {sortedLeaveTypes.map((lt) => (
                    <tr
                      key={lt.id}
                      className="hover:bg-slate-50/60 dark:hover:bg-slate-800/30 transition-colors"
                    >
                      <td className="py-3.5 px-5 font-mono font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {lt.code}
                      </td>
                      <td className="py-3.5 px-4 text-slate-900 dark:text-slate-100 font-medium whitespace-nowrap">
                        {lt.name}
                      </td>
                      <td className="py-3.5 px-4 tabular-nums text-slate-800 dark:text-slate-200 whitespace-nowrap">
                        {lt.isUnlimited ? 'No limit' : lt.daysPerYear}
                      </td>
                      <td className="py-3.5 px-4 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {lt.isPaid ? 'Yes' : ''}
                      </td>
                      <td className="py-3.5 px-4 tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {lt.carryForwardMax > 0 ? lt.carryForwardMax : ''}
                      </td>
                      <td className="py-3.5 px-4 tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {lt.afterMonthsOfService > 0 ? lt.afterMonthsOfService : ''}
                      </td>
                      <td className="py-3.5 px-4 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {lt.encashable ? 'Yes' : ''}
                      </td>
                      <td className="py-3.5 px-4 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {lt.halfDayAllowed ? 'Yes' : ''}
                      </td>
                      <td
                        className={`py-3.5 px-4 text-xs font-medium whitespace-nowrap ${
                          lt.status === 'Active'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-slate-400 dark:text-slate-500'
                        }`}
                      >
                        {lt.status}
                      </td>
                      <td className="py-3.5 px-5 text-right whitespace-nowrap">
                        {permissions.edit && (
                          <button
                            type="button"
                            onClick={() => openEditLeaveTypeModal(lt)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0"
                          >
                            <Pencil className="w-3 h-3" /> Edit
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500 dark:text-slate-400 px-1">
          <span>
            Assign these leave types to employees and log leaves under{' '}
            <span className="font-medium text-slate-700 dark:text-slate-300">
              HR › Operations › Leaves
            </span>
            .
          </span>
          {onNavigateTab && (
            <button
              type="button"
              onClick={() => onNavigateTab('leaves')}
              className="font-medium text-slate-800 dark:text-slate-200 underline underline-offset-4 hover:text-slate-950 dark:hover:text-white"
            >
              Open Employee Leave Tracker →
            </button>
          )}
        </div>

        {/* Add / Edit Leave Type Modal */}
        {leaveTypeModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-lg w-full p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                  {editingLeaveType ? `Edit leave type — ${editingLeaveType.code}` : 'New leave type'}
                </h3>
                <button
                  type="button"
                  onClick={() => setLeaveTypeModal(false)}
                  aria-label="Close modal"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <form onSubmit={handleSaveLeaveType} className="space-y-4 text-sm">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">Code *</label>
                    <input
                      required
                      maxLength={12}
                      placeholder="e.g. CL, ML"
                      value={ltForm.code}
                      onChange={(e) => setLtForm({ ...ltForm, code: e.target.value.toUpperCase() })}
                      className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono uppercase"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">Name *</label>
                    <input
                      required
                      maxLength={80}
                      placeholder="e.g. Casual leave"
                      value={ltForm.name}
                      onChange={(e) => setLtForm({ ...ltForm, name: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">Days a year</label>
                    <input
                      type="number"
                      min="0"
                      max="366"
                      disabled={ltForm.isUnlimited}
                      value={ltForm.isUnlimited ? '0' : ltForm.daysPerYear}
                      onChange={(e) => setLtForm({ ...ltForm, daysPerYear: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono disabled:opacity-50"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">Carry forward up to (days)</label>
                    <input
                      type="number"
                      min="0"
                      max="366"
                      disabled={ltForm.isUnlimited}
                      value={ltForm.isUnlimited ? '0' : ltForm.carryForwardMax}
                      onChange={(e) => setLtForm({ ...ltForm, carryForwardMax: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono disabled:opacity-50"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">After months of service</label>
                    <input
                      type="number"
                      min="0"
                      max="120"
                      value={ltForm.afterMonthsOfService}
                      onChange={(e) => setLtForm({ ...ltForm, afterMonthsOfService: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">Status</label>
                    <select
                      value={ltForm.status}
                      onChange={(e) =>
                        setLtForm({ ...ltForm, status: e.target.value as LeaveType['status'] })
                      }
                      className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                    >
                      <option value="Active">Active</option>
                      <option value="Inactive">Inactive</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 pt-1">
                  <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={ltForm.isUnlimited}
                      onChange={(e) =>
                        setLtForm({
                          ...ltForm,
                          isUnlimited: e.target.checked,
                          carryForwardMax: e.target.checked ? '0' : ltForm.carryForwardMax,
                        })
                      }
                    />
                    Unlimited days (No limit)
                  </label>
                  <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={ltForm.isPaid}
                      onChange={(e) => setLtForm({ ...ltForm, isPaid: e.target.checked })}
                    />
                    Paid leave
                  </label>
                  <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={ltForm.encashable}
                      onChange={(e) => setLtForm({ ...ltForm, encashable: e.target.checked })}
                    />
                    Encashable on exit / year-end
                  </label>
                  <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={ltForm.halfDayAllowed}
                      onChange={(e) => setLtForm({ ...ltForm, halfDayAllowed: e.target.checked })}
                    />
                    Half day allowed
                  </label>
                </div>

                <div className="flex justify-end gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => setLeaveTypeModal(false)}
                    className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingLt}
                    className="px-4 py-2 rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 disabled:opacity-60"
                  >
                    {savingLt ? 'Saving...' : editingLeaveType ? 'Save changes' : 'Create leave type'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ======================================================
  // MODE 2: HR › Operations › Leaves (Assign & Track)
  // ======================================================
  return (
    <div className="space-y-5">
      {/* Header + Action Controls */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Employee Leave Assignments &amp; Tracker
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Assign Pakistan statutory leave quotas to employees, validate 12-month Annual Leave
            tenure, and track approved or pending leave balances.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {permissions.create && (
            <>
              <button
                type="button"
                disabled={busyBulkAssign}
                onClick={handleAssignAllActiveEmployees}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                <UserCheck className="w-3.5 h-3.5" />
                {busyBulkAssign ? 'Assigning...' : `Assign All Active (${selectedYear})`}
              </button>
              <button
                type="button"
                disabled={employees.length === 0 || leaveTypes.length === 0}
                onClick={() => openAssignQuotaModal()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" /> Assign Employee Quota
              </button>
              <button
                type="button"
                disabled={employees.length === 0 || activeLeaveTypes.length === 0}
                onClick={() => openRecordLeaveModal()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <CalendarCheck className="w-4 h-4" /> Record Leave
              </button>
            </>
          )}
        </div>
      </div>

      {/* Warning banner if Leave Types are not configured yet */}
      {leaveTypes.length === 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200">
          <span>
            No leave types are configured yet. Load Pakistan defaults (CL, SL, AL, UL) before
            assigning quotas to employees.
          </span>
          <div className="flex items-center gap-2">
            {(permissions.create || permissions.edit) && (
              <button
                type="button"
                disabled={busyDefaults}
                onClick={handleLoadPakistanDefaults}
                className="px-3 py-1.5 rounded-md bg-amber-900 text-white dark:bg-amber-200 dark:text-amber-950 font-medium whitespace-nowrap"
              >
                {busyDefaults ? 'Loading...' : 'Load Pakistan defaults'}
              </button>
            )}
            {onNavigateTab && (
              <button
                type="button"
                onClick={() => onNavigateTab('leave_types')}
                className="px-3 py-1.5 rounded-md border border-amber-300 dark:border-amber-700 font-medium whitespace-nowrap"
              >
                Open Leave types
              </button>
            )}
          </div>
        </div>
      )}

      {/* Compact Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Active Leave Types</div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {trackerSummary.activeTypesCount}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            Employees with Quotas ({selectedYear})
          </div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {trackerSummary.assignedEmployees}{' '}
            <span className="text-xs font-normal text-slate-500">
              / {employees.filter((e) => e.status === 'Active').length} active
            </span>
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            Approved Leave Days ({selectedYear})
          </div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
            {trackerSummary.approvedDays}
          </div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            Pending Requests ({selectedYear})
          </div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-amber-700 dark:text-amber-400">
            {trackerSummary.pendingCount}
          </div>
        </div>
      </div>

      {/* Filters & Segmented Sub-View */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg">
          <button
            type="button"
            onClick={() => setTrackerView('balances')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              trackerView === 'balances'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            Employee Leave Balances ({balanceRows.length})
          </button>
          <button
            type="button"
            onClick={() => setTrackerView('history')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              trackerView === 'history'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            Leave History &amp; Requests ({filteredLeaves.length})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedYear}
            onChange={(e) => setSelectedYear(Number(e.target.value))}
            className="px-3 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900 font-mono"
            aria-label="Leave year"
          >
            {[currentYear - 1, currentYear, currentYear + 1].map((yr) => (
              <option key={yr} value={yr}>
                Year {yr}
              </option>
            ))}
          </select>

          <select
            value={employeeFilterId}
            onChange={(e) => setEmployeeFilterId(e.target.value)}
            className="px-3 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900"
            aria-label="Filter by employee"
          >
            <option value="ALL">All Employees</option>
            {employees.map((emp) => (
              <option key={emp.id} value={emp.id}>
                {emp.fullName} ({emp.empCode})
              </option>
            ))}
          </select>

          {trackerView === 'history' && (
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-3 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900"
              aria-label="Filter by status"
            >
              <option value="ALL">All Statuses</option>
              <option value="Pending">Pending</option>
              <option value="Approved">Approved</option>
              <option value="Rejected">Rejected</option>
              <option value="Cancelled">Cancelled</option>
            </select>
          )}

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search employee or leave..."
              className="pl-8 pr-3 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900 w-52"
            />
          </div>
        </div>
      </div>

      {/* Sub-View 1: Employee Leave Balances */}
      {trackerView === 'balances' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          {balanceRows.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                No leave quotas assigned for {selectedYear}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                Click <span className="font-semibold">Assign All Active ({selectedYear})</span> to
                automatically assign active Pakistan leave quotas to every active employee, or
                assign an individual employee quota.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-900">
                    <th className="py-3 px-5">Employee &amp; Tenure</th>
                    <th className="py-3 px-4">Leave Type</th>
                    <th className="py-3 px-4 text-right">Entitled</th>
                    <th className="py-3 px-4 text-right">Used (Appr.)</th>
                    <th className="py-3 px-4 text-right">Pending</th>
                    <th className="py-3 px-4 text-right">Remaining</th>
                    <th className="py-3 px-4">Eligibility &amp; Status</th>
                    <th className="py-3 px-5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                  {balanceRows.map((row) => {
                    const { assignment, employee, leaveType } = row;
                    return (
                      <tr key={assignment.id}>
                        <td className="py-3.5 px-5">
                          <div className="font-medium text-slate-900 dark:text-slate-100">
                            {assignment.employeeName}
                          </div>
                          <div className="text-xs text-slate-500 font-mono">
                            {employee?.empCode || '—'} · Joined {employee?.joinDate || '—'} ·{' '}
                            {row.tenureMonths} mo
                          </div>
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="font-medium text-slate-800 dark:text-slate-200">
                            <span className="font-mono">{assignment.leaveCode}</span> ·{' '}
                            {assignment.leaveName}
                          </div>
                          <div className="text-xs text-slate-500">
                            {leaveType?.isPaid ? 'Paid' : 'Unpaid'}
                            {leaveType?.halfDayAllowed ? ' · Half-day OK' : ' · Full-day only'}
                            {leaveType?.encashable ? ' · Encashable' : ''}
                          </div>
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono tabular-nums">
                          {row.totalEntitled === null ? (
                            <span className="text-slate-600 dark:text-slate-300">No limit</span>
                          ) : (
                            <div>
                              <span className="font-medium">{row.totalEntitled}</span>
                              {assignment.carryForwardDays > 0 && (
                                <div className="text-[11px] text-slate-500">
                                  ({assignment.allocatedDays} + {assignment.carryForwardDays} CF)
                                </div>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          {row.approvedDays}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono tabular-nums text-amber-700 dark:text-amber-400">
                          {row.pendingDays}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono tabular-nums font-semibold">
                          {row.remaining === null ? (
                            <span className="text-slate-500 font-normal">Unlimited</span>
                          ) : (
                            <span
                              className={
                                row.remaining <= 0
                                  ? 'text-red-600 dark:text-red-400'
                                  : 'text-emerald-700 dark:text-emerald-400'
                              }
                            >
                              {row.remaining}
                            </span>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-xs">
                          {assignment.status === 'Suspended' ? (
                            <span className="text-red-600 dark:text-red-400 font-medium">
                              Suspended
                            </span>
                          ) : row.isEligible ? (
                            <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                              Eligible
                            </span>
                          ) : (
                            <span className="text-amber-700 dark:text-amber-400 font-medium">
                              After {row.requiredMonths} mo ({row.tenureMonths} mo)
                            </span>
                          )}
                        </td>
                        <td className="py-3.5 px-5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-2">
                            {permissions.create && (
                              <button
                                type="button"
                                onClick={() =>
                                  openRecordLeaveModal({
                                    employeeId: assignment.employeeId,
                                    leaveTypeId: assignment.leaveTypeId,
                                  })
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                              >
                                <Plus className="w-3 h-3" /> Leave
                              </button>
                            )}
                            {permissions.edit && (
                              <button
                                type="button"
                                onClick={() =>
                                  openAssignQuotaModal({
                                    employeeId: assignment.employeeId,
                                    leaveTypeId: assignment.leaveTypeId,
                                    assignment,
                                  })
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                              >
                                <Pencil className="w-3 h-3" /> Quota
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Sub-View 2: Leave History & Requests */}
      {trackerView === 'history' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          {filteredLeaves.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                No leave entries found for {selectedYear}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Click <span className="font-semibold">Record Leave</span> to log or approve an
                employee leave.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-900">
                    <th className="py-3 px-5">Employee</th>
                    <th className="py-3 px-4">Leave Type</th>
                    <th className="py-3 px-4">Dates</th>
                    <th className="py-3 px-4 text-right">Days</th>
                    <th className="py-3 px-4">Reason</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                  {filteredLeaves.map((lv) => (
                    <tr key={lv.id}>
                      <td className="py-3.5 px-5 font-medium text-slate-900 dark:text-slate-100">
                        {lv.employeeName}
                      </td>
                      <td className="py-3.5 px-4">
                        <span className="font-mono font-medium">{lv.leaveCode}</span> ·{' '}
                        {lv.leaveName}{' '}
                        <span className="text-xs text-slate-500">
                          ({lv.isPaid ? 'Paid' : 'Unpaid'})
                        </span>
                      </td>
                      <td className="py-3.5 px-4 font-mono tabular-nums text-xs text-slate-700 dark:text-slate-300">
                        {lv.startDate === lv.endDate
                          ? lv.startDate
                          : `${lv.startDate} → ${lv.endDate}`}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums">
                        {lv.isHalfDay ? `0.5 (${lv.halfDaySession || 'Half'})` : lv.daysCount}
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-600 dark:text-slate-400 max-w-xs truncate">
                        {lv.reason || '—'}
                      </td>
                      <td className="py-3.5 px-4 text-xs font-medium">
                        <span
                          className={
                            lv.status === 'Approved'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : lv.status === 'Pending'
                              ? 'text-amber-700 dark:text-amber-400'
                              : lv.status === 'Rejected'
                              ? 'text-red-600 dark:text-red-400'
                              : 'text-slate-500'
                          }
                        >
                          {lv.status}
                        </span>
                      </td>
                      <td className="py-3.5 px-5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {lv.status === 'Pending' && permissions.approve && (
                            <>
                              <button
                                type="button"
                                onClick={async () => {
                                  await updateEmployeeLeaveStatus(lv.id, 'Approved', actorName);
                                  onNotice(`Approved ${lv.leaveCode} leave for ${lv.employeeName}.`);
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md bg-emerald-700 text-white hover:bg-emerald-800 whitespace-nowrap shrink-0"
                              >
                                <Check className="w-3 h-3" /> Approve
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  await updateEmployeeLeaveStatus(lv.id, 'Rejected');
                                  onNotice(`Rejected ${lv.leaveCode} leave for ${lv.employeeName}.`);
                                }}
                                className="px-2.5 py-1 text-xs font-medium rounded-md border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 hover:bg-red-50 dark:hover:bg-red-950/40 whitespace-nowrap shrink-0"
                              >
                                Reject
                              </button>
                            </>
                          )}
                          {(lv.status === 'Pending' || lv.status === 'Approved') && permissions.edit && (
                            <button
                              type="button"
                              onClick={async () => {
                                await updateEmployeeLeaveStatus(lv.id, 'Cancelled');
                                onNotice(`Cancelled ${lv.leaveCode} leave for ${lv.employeeName}.`);
                              }}
                              className="px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                            >
                              Cancel
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Assign Employee Quota Modal */}
      {quotaModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold">Assign Leave Quota to Employee</h3>
              <button type="button" onClick={() => setQuotaModal(false)} aria-label="Close modal">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveQuota} className="space-y-3 text-sm">
              <div>
                <label className="block text-xs text-slate-500 mb-1">Employee *</label>
                <select
                  value={quotaForm.employeeId}
                  onChange={(e) =>
                    handleQuotaTypeOrEmployeeChange(
                      e.target.value,
                      quotaForm.leaveTypeId,
                      Number(quotaForm.year) || selectedYear
                    )
                  }
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                >
                  {employees.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.fullName} ({e.empCode} · Joined {e.joinDate})
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Leave Type *</label>
                  <select
                    value={quotaForm.leaveTypeId}
                    onChange={(e) =>
                      handleQuotaTypeOrEmployeeChange(
                        quotaForm.employeeId,
                        e.target.value,
                        Number(quotaForm.year) || selectedYear
                      )
                    }
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  >
                    {sortedLeaveTypes.map((lt) => (
                      <option key={lt.id} value={lt.id}>
                        {lt.code} — {lt.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Leave Year *</label>
                  <input
                    type="number"
                    min="2020"
                    max="2040"
                    required
                    value={quotaForm.year}
                    onChange={(e) =>
                      handleQuotaTypeOrEmployeeChange(
                        quotaForm.employeeId,
                        quotaForm.leaveTypeId,
                        Number(e.target.value) || selectedYear
                      )
                    }
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Allocated Days *</label>
                  <input
                    type="number"
                    min="0"
                    max="366"
                    step="0.5"
                    disabled={leaveTypes.find((t) => t.id === quotaForm.leaveTypeId)?.isUnlimited}
                    value={
                      leaveTypes.find((t) => t.id === quotaForm.leaveTypeId)?.isUnlimited
                        ? '0'
                        : quotaForm.allocatedDays
                    }
                    onChange={(e) => setQuotaForm({ ...quotaForm, allocatedDays: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono disabled:opacity-50"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Carry Forward Days</label>
                  <input
                    type="number"
                    min="0"
                    max="366"
                    step="0.5"
                    disabled={leaveTypes.find((t) => t.id === quotaForm.leaveTypeId)?.isUnlimited}
                    value={
                      leaveTypes.find((t) => t.id === quotaForm.leaveTypeId)?.isUnlimited
                        ? '0'
                        : quotaForm.carryForwardDays
                    }
                    onChange={(e) =>
                      setQuotaForm({ ...quotaForm, carryForwardDays: e.target.value })
                    }
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono disabled:opacity-50"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs text-slate-500 mb-1">Assignment Status</label>
                <select
                  value={quotaForm.status}
                  onChange={(e) =>
                    setQuotaForm({
                      ...quotaForm,
                      status: e.target.value as LeaveAssignment['status'],
                    })
                  }
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                >
                  <option value="Active">Active</option>
                  <option value="Suspended">Suspended</option>
                </select>
              </div>
              <div>
                <label className="block text-xs text-slate-500 mb-1">Notes</label>
                <input
                  value={quotaForm.notes}
                  onChange={(e) => setQuotaForm({ ...quotaForm, notes: e.target.value })}
                  placeholder="Optional carry-forward or probation note"
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                />
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setQuotaModal(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingQuota}
                  className="px-4 py-2 rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 disabled:opacity-60"
                >
                  {savingQuota ? 'Saving...' : 'Save Quota'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Record / Apply Employee Leave Modal */}
      {leaveModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-lg w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold">Record / Assign Employee Leave</h3>
              <button type="button" onClick={() => setLeaveModal(false)} aria-label="Close modal">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleRecordLeaveSubmit} className="space-y-3 text-sm">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Employee *</label>
                  <select
                    value={leaveForm.employeeId}
                    onChange={(e) => setLeaveForm({ ...leaveForm, employeeId: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  >
                    {employees.map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.fullName} ({e.empCode})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Leave Type *</label>
                  <select
                    value={leaveForm.leaveTypeId}
                    onChange={(e) => {
                      const nextLt = leaveTypes.find((t) => t.id === e.target.value);
                      const allowHalf = Boolean(nextLt?.halfDayAllowed);
                      const keepHalf = allowHalf && leaveForm.isHalfDay;
                      setLeaveForm({
                        ...leaveForm,
                        leaveTypeId: e.target.value,
                        isHalfDay: keepHalf,
                        daysCount: keepHalf
                          ? '0.5'
                          : String(inclusiveDaysBetween(leaveForm.startDate, leaveForm.endDate)),
                      });
                    }}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  >
                    {activeLeaveTypes.map((lt) => (
                      <option key={lt.id} value={lt.id}>
                        {lt.code} — {lt.name} ({lt.isPaid ? 'Paid' : 'Unpaid'})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Balance & Eligibility context strip */}
              {selectedModalLeaveType && selectedModalEmployee && (
                <div className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-slate-600 dark:text-slate-400">
                      Tenure:{' '}
                      <span className="font-mono font-medium text-slate-900 dark:text-slate-100">
                        {selectedModalEmpTenure} mo
                      </span>
                      {selectedModalLeaveType.afterMonthsOfService > 0 && (
                        <span>
                          {' '}
                          (req. {selectedModalLeaveType.afterMonthsOfService} mo)
                        </span>
                      )}
                    </span>
                    <span className="font-mono text-slate-700 dark:text-slate-300">
                      {selectedModalAssignment
                        ? selectedModalRemaining === null
                          ? 'Remaining: No limit'
                          : `Remaining (${selectedModalYear}): ${selectedModalRemaining} day(s)`
                        : `No quota assigned for ${selectedModalYear}`}
                    </span>
                  </div>
                  {selectedModalLeaveType.afterMonthsOfService > 0 &&
                    selectedModalEmpTenure < selectedModalLeaveType.afterMonthsOfService && (
                      <div className="text-amber-700 dark:text-amber-400 font-medium">
                        Notice: Employee has {selectedModalEmpTenure} months of service;{' '}
                        {selectedModalLeaveType.name} requires{' '}
                        {selectedModalLeaveType.afterMonthsOfService} months under Pakistan labour
                        policy.
                      </div>
                    )}
                </div>
              )}

              {/* Half day toggle */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <label
                  className={`flex items-center gap-2 text-xs ${
                    selectedModalLeaveType?.halfDayAllowed
                      ? 'text-slate-700 dark:text-slate-300 cursor-pointer'
                      : 'text-slate-400 dark:text-slate-500 cursor-not-allowed'
                  }`}
                >
                  <input
                    type="checkbox"
                    disabled={!selectedModalLeaveType?.halfDayAllowed}
                    checked={Boolean(selectedModalLeaveType?.halfDayAllowed && leaveForm.isHalfDay)}
                    onChange={(e) => {
                      const nextHalf = e.target.checked;
                      setLeaveForm({
                        ...leaveForm,
                        isHalfDay: nextHalf,
                        endDate: nextHalf ? leaveForm.startDate : leaveForm.endDate,
                        daysCount: nextHalf
                          ? '0.5'
                          : String(inclusiveDaysBetween(leaveForm.startDate, leaveForm.endDate)),
                      });
                    }}
                  />
                  Half day leave (0.5 day)
                  {selectedModalLeaveType && !selectedModalLeaveType.halfDayAllowed && (
                    <span className="text-[11px]">(Not allowed for {selectedModalLeaveType.code})</span>
                  )}
                </label>

                {selectedModalLeaveType?.halfDayAllowed && leaveForm.isHalfDay && (
                  <select
                    value={leaveForm.halfDaySession}
                    onChange={(e) =>
                      setLeaveForm({
                        ...leaveForm,
                        halfDaySession: e.target.value as 'First Half' | 'Second Half',
                      })
                    }
                    className="px-2.5 py-1 text-xs border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950"
                  >
                    <option value="First Half">First Half</option>
                    <option value="Second Half">Second Half</option>
                  </select>
                )}
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Start Date *</label>
                  <input
                    type="date"
                    required
                    value={leaveForm.startDate}
                    onChange={(e) => {
                      const nextStart = e.target.value;
                      const nextEnd =
                        leaveForm.isHalfDay || nextStart > leaveForm.endDate
                          ? nextStart
                          : leaveForm.endDate;
                      setLeaveForm({
                        ...leaveForm,
                        startDate: nextStart,
                        endDate: nextEnd,
                        daysCount: leaveForm.isHalfDay
                          ? '0.5'
                          : String(inclusiveDaysBetween(nextStart, nextEnd)),
                      });
                    }}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">End Date *</label>
                  <input
                    type="date"
                    required
                    disabled={Boolean(selectedModalLeaveType?.halfDayAllowed && leaveForm.isHalfDay)}
                    min={leaveForm.startDate}
                    value={leaveForm.isHalfDay ? leaveForm.startDate : leaveForm.endDate}
                    onChange={(e) => {
                      const nextEnd = e.target.value;
                      setLeaveForm({
                        ...leaveForm,
                        endDate: nextEnd,
                        daysCount: String(inclusiveDaysBetween(leaveForm.startDate, nextEnd)),
                      });
                    }}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono disabled:opacity-50"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Days Count *</label>
                  <input
                    type="number"
                    step="0.5"
                    min="0.5"
                    max="366"
                    required
                    disabled={Boolean(selectedModalLeaveType?.halfDayAllowed && leaveForm.isHalfDay)}
                    value={leaveForm.isHalfDay ? '0.5' : leaveForm.daysCount}
                    onChange={(e) => setLeaveForm({ ...leaveForm, daysCount: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono disabled:opacity-50"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Status</label>
                  <select
                    value={leaveForm.status}
                    onChange={(e) =>
                      setLeaveForm({
                        ...leaveForm,
                        status: e.target.value as EmployeeLeave['status'],
                      })
                    }
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  >
                    <option value="Pending">Pending</option>
                    {permissions.approve && <option value="Approved">Approved</option>}
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Reason / Note</label>
                  <input
                    value={leaveForm.reason}
                    onChange={(e) => setLeaveForm({ ...leaveForm, reason: e.target.value })}
                    placeholder="e.g. Family urgency, fever"
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setLeaveModal(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingLeave}
                  className="px-4 py-2 rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 disabled:opacity-60"
                >
                  {savingLeave ? 'Saving...' : 'Save Leave Entry'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
