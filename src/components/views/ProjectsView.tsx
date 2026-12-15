import React, { useMemo, useState } from 'react';
import {
  Ban,
  Building2,
  Check,
  CheckSquare,
  Cloud,
  Code2,
  FolderKanban,
  Globe,
  Layers,
  Link2,
  Monitor,
  Pencil,
  Plus,
  Receipt,
  Search,
  ShieldCheck,
  Smartphone,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import {
  Account,
  Allocation,
  Customer,
  Employee,
  Milestone,
  ModulePermissions,
  Project,
  ProjectDefinition,
  ProjectType,
  SupportModel,
  formatCurrency,
  todayIso,
} from '../../types/cms';
import {
  attachProjectsToCustomer,
  createAllocation,
  createInvoice,
  createMilestone,
  deleteRecord,
  saveProject,
  saveProjectDefinition,
  updateMilestoneStatus,
} from '../../services/cmsActions';
import { CsvImportModal } from '../CsvImportModal';
import { CustomerCombobox } from '../CustomerCombobox';

interface ProjectsViewProps {
  uid: string;
  projectDefinitions: ProjectDefinition[];
  projects: Project[];
  customers: Customer[];
  milestones: Milestone[];
  allocations: Allocation[];
  employees: Employee[];
  accounts: Account[];
  permissions: ModulePermissions;
}

const SUPPORT_MODELS: SupportModel[] = [
  'Dedicated SLA 24/7',
  'Managed Cloud Retainer',
  'Standard Business Hours',
  'On-Demand T&M',
];

const PROJECT_TYPES: ProjectType[] = [
  'Desktop',
  'Cloud',
  'Mobile',
  'Web',
  'Hybrid',
  'API & Backend',
];

const PROJECT_TYPE_ICONS: Record<ProjectType, React.FC<{ className?: string }>> = {
  Desktop: Monitor,
  Cloud: Cloud,
  Mobile: Smartphone,
  Web: Globe,
  Hybrid: Layers,
  'API & Backend': Code2,
};

function suggestNextDefCode(defs: ProjectDefinition[], type: ProjectType): string {
  const prefixMap: Record<ProjectType, string> = {
    Desktop: 'DSK',
    Cloud: 'CLD',
    Mobile: 'MOB',
    Web: 'WEB',
    Hybrid: 'HYB',
    'API & Backend': 'API',
  };
  const tag = prefixMap[type] || 'PRJ';
  const nextNum = defs.length + 1;
  return `PRJ-${tag}-${String(nextNum).padStart(2, '0')}`;
}

export const ProjectsView: React.FC<ProjectsViewProps> = ({
  uid,
  projectDefinitions,
  projects,
  customers,
  milestones,
  allocations,
  employees,
  accounts,
  permissions,
}) => {
  const [subTab, setSubTab] = useState<'assigned' | 'catalog'>('assigned');
  const [selectedProjectId, setSelectedProjectId] = useState<string>(projects[0]?.id || '');
  const [customerFilter, setCustomerFilter] = useState<string>('ALL');
  const [typeFilter, setTypeFilter] = useState<'ALL' | ProjectType>('ALL');
  const [catalogSearch, setCatalogSearch] = useState('');

  // Modals
  const [defModalOpen, setDefModalOpen] = useState(false);
  const [editingDef, setEditingDef] = useState<ProjectDefinition | null>(null);
  const [attachModalOpen, setAttachModalOpen] = useState(false);
  const [attachMode, setAttachMode] = useState<'fromList' | 'custom'>('fromList');
  const [editingAssignedProject, setEditingAssignedProject] = useState<Project | null>(null);
  const [msModalOpen, setMsModalOpen] = useState(false);
  const [allocModalOpen, setAllocModalOpen] = useState(false);
  const [importMode, setImportMode] = useState<'catalog' | 'projects' | 'milestones' | 'allocations' | null>(null);

  const [busyId, setBusyId] = useState<string | null>(null);
  const [savingAttach, setSavingAttach] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Catalog Project Definition Form
  const [defForm, setDefForm] = useState({
    projectCode: suggestNextDefCode(projectDefinitions, 'Cloud'),
    name: '',
    projectType: 'Cloud' as ProjectType,
    description: '',
    defaultSupportModel: 'Managed Cloud Retainer' as SupportModel,
    defaultMonthlyFee: '75000',
    defaultContractValue: '1500000',
    status: 'Active' as 'Active' | 'Archived',
  });

  // Attach Project(s) to Customer state
  const [attachCustomerId, setAttachCustomerId] = useState<string>(customers[0]?.id || '');
  const [selectedDefIds, setSelectedDefIds] = useState<string[]>([]);
  const [attachSearch, setAttachSearch] = useState('');
  const [attachStartDate, setAttachStartDate] = useState(todayIso());
  const [attachTargetDate, setAttachTargetDate] = useState('2027-02-28');

  // Custom / Edit Assigned Project Form
  const [projForm, setProjForm] = useState({
    customerId: customers[0]?.id || '',
    code: `PRJ-${Math.floor(100 + Math.random() * 899)}`,
    name: '',
    projectType: 'Cloud' as ProjectType,
    supportModel: 'Managed Cloud Retainer' as SupportModel,
    supportMonthlyFee: '75000',
    slaResponseHours: '4',
    contractValue: '1500000',
    startDate: todayIso(),
    targetDate: '2027-02-28',
    status: 'In Progress' as Project['status'],
    progress: '15',
    description: '',
    alsoSaveToCatalog: true,
  });

  const [msForm, setMsForm] = useState({
    title: '',
    deliverables: '',
    dueDate: todayIso(),
    billingAmount: '350000',
    status: 'Pending' as Milestone['status'],
  });

  const [allocForm, setAllocForm] = useState({
    employeeId: employees[0]?.id || '',
    roleOnProject: 'Senior Software Engineer',
    allocationPct: '50',
    hourlyRate: '3200',
    startDate: todayIso(),
    endDate: '2027-01-31',
  });

  const showNotice = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 4500);
  };

  const filteredAssignedProjects = useMemo(() => {
    return projects.filter((p) => {
      if (customerFilter !== 'ALL' && p.customerId !== customerFilter) return false;
      if (typeFilter !== 'ALL' && (p.projectType || 'Cloud') !== typeFilter) return false;
      return true;
    });
  }, [projects, customerFilter, typeFilter]);

  // Group filtered projects by Customer so multiple projects per customer are unmistakable
  const projectsByCustomer = useMemo(() => {
    const groups = new Map<string, { customerId: string; customerName: string; items: Project[] }>();
    for (const p of filteredAssignedProjects) {
      const existing = groups.get(p.customerId);
      if (existing) {
        existing.items.push(p);
      } else {
        groups.set(p.customerId, {
          customerId: p.customerId,
          customerName: p.customerName,
          items: [p],
        });
      }
    }
    return Array.from(groups.values()).sort((a, b) => a.customerName.localeCompare(b.customerName));
  }, [filteredAssignedProjects]);

  const activeProject =
    filteredAssignedProjects.find((p) => p.id === selectedProjectId) ||
    filteredAssignedProjects[0] ||
    projects[0] ||
    null;

  const filteredCatalog = useMemo(() => {
    return projectDefinitions
      .filter((d) => {
        if (typeFilter !== 'ALL' && d.projectType !== typeFilter) return false;
        if (!catalogSearch.trim()) return true;
        const q = catalogSearch.toLowerCase();
        return (
          d.projectCode.toLowerCase().includes(q) ||
          d.name.toLowerCase().includes(q) ||
          d.projectType.toLowerCase().includes(q) ||
          (d.description || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.projectCode.localeCompare(b.projectCode));
  }, [projectDefinitions, typeFilter, catalogSearch]);

  const openCreateDefModal = () => {
    setEditingDef(null);
    setDefForm({
      projectCode: suggestNextDefCode(projectDefinitions, 'Cloud'),
      name: '',
      projectType: 'Cloud',
      description: '',
      defaultSupportModel: 'Managed Cloud Retainer',
      defaultMonthlyFee: '75000',
      defaultContractValue: '1500000',
      status: 'Active',
    });
    setDefModalOpen(true);
  };

  const openEditDefModal = (def: ProjectDefinition) => {
    setEditingDef(def);
    setDefForm({
      projectCode: def.projectCode,
      name: def.name,
      projectType: def.projectType,
      description: def.description || '',
      defaultSupportModel: def.defaultSupportModel,
      defaultMonthlyFee: String(def.defaultMonthlyFee),
      defaultContractValue: String(def.defaultContractValue),
      status: def.status,
    });
    setDefModalOpen(true);
  };

  const handleSaveProjectDef = async (e: React.FormEvent) => {
    e.preventDefault();
    await saveProjectDefinition(uid, {
      id: editingDef?.id,
      projectCode: defForm.projectCode,
      name: defForm.name,
      projectType: defForm.projectType,
      description: defForm.description,
      defaultSupportModel: defForm.defaultSupportModel,
      defaultMonthlyFee: Number(defForm.defaultMonthlyFee) || 0,
      defaultContractValue: Number(defForm.defaultContractValue) || 0,
      status: defForm.status,
    });
    setDefModalOpen(false);
    showNotice(
      editingDef
        ? `Updated Project "${defForm.projectCode} — ${defForm.name}" in Project List.`
        : `Defined Project "${defForm.projectCode} — ${defForm.name}" (${defForm.projectType}) in Project List.`
    );
  };

  const openAttachModal = (presetDefIds: string[] = [], presetCustomerId?: string) => {
    const firstActiveId =
      customers.find((c) => c.status !== 'Blacklisted')?.id || customers[0]?.id || '';
    const defaultId =
      presetCustomerId || (customerFilter !== 'ALL' ? customerFilter : firstActiveId);
    setErrorMsg(null);
    setEditingAssignedProject(null);
    setAttachMode(projectDefinitions.length > 0 ? 'fromList' : 'custom');
    setAttachCustomerId(defaultId);
    setSelectedDefIds(presetDefIds);
    setAttachSearch('');
    setProjForm({
      customerId: defaultId,
      code: suggestNextDefCode(projectDefinitions, 'Cloud'),
      name: '',
      projectType: 'Cloud',
      supportModel: 'Managed Cloud Retainer',
      supportMonthlyFee: '75000',
      slaResponseHours: '4',
      contractValue: '1500000',
      startDate: todayIso(),
      targetDate: '2027-02-28',
      status: 'In Progress',
      progress: '15',
      description: '',
      alsoSaveToCatalog: true,
    });
    setAttachModalOpen(true);
  };

  const openEditAssignedModal = (p: Project) => {
    setEditingAssignedProject(p);
    setAttachMode('custom');
    setProjForm({
      customerId: p.customerId,
      code: p.code,
      name: p.name,
      projectType: p.projectType || 'Cloud',
      supportModel: p.supportModel,
      supportMonthlyFee: String(p.supportMonthlyFee),
      slaResponseHours: String(p.slaResponseHours || 4),
      contractValue: String(p.contractValue),
      startDate: p.startDate || todayIso(),
      targetDate: p.targetDate || '2027-02-28',
      status: p.status,
      progress: String(p.progress),
      description: p.description || '',
      alsoSaveToCatalog: false,
    });
    setAttachModalOpen(true);
  };

  const handleAttachFromList = async (e: React.FormEvent) => {
    e.preventDefault();
    const customer = customers.find((c) => c.id === attachCustomerId);
    if (!customer) return;
    if (customer.status === 'Blacklisted') {
      setErrorMsg(
        `Service Stopped: ${customer.companyName} is Blacklisted.${
          customer.blacklistReason ? ` Reason: ${customer.blacklistReason}` : ''
        } Cannot attach new projects until service is restored.`
      );
      return;
    }
    const chosenDefs = projectDefinitions.filter((d) => selectedDefIds.includes(d.id));
    if (chosenDefs.length === 0) {
      showNotice('Select at least one project from the Project List to attach.');
      return;
    }
    setErrorMsg(null);

    setSavingAttach(true);
    try {
      const createdIds = await attachProjectsToCustomer(uid, customer, chosenDefs, projects, {
        startDate: attachStartDate,
        targetDate: attachTargetDate,
        slaResponseHours: 4,
      });
      if (createdIds[0]) setSelectedProjectId(createdIds[0]);
      setAttachModalOpen(false);
      setSubTab('assigned');
      showNotice(
        `Attached ${chosenDefs.length} project(s) (${chosenDefs.map((d) => d.projectCode).join(', ')}) to ${customer.companyName}.`
      );
    } finally {
      setSavingAttach(false);
    }
  };

  const handleSaveCustomOrEditedProject = async (e: React.FormEvent) => {
    e.preventDefault();
    const customer = customers.find((c) => c.id === projForm.customerId);
    if (!customer) return;
    if (!editingAssignedProject && customer.status === 'Blacklisted') {
      setErrorMsg(
        `Service Stopped: ${customer.companyName} is Blacklisted.${
          customer.blacklistReason ? ` Reason: ${customer.blacklistReason}` : ''
        } Restore service before creating a new project.`
      );
      return;
    }
    setErrorMsg(null);
    setSavingAttach(true);
    try {
      let linkedDefId = editingAssignedProject?.projectDefId;
      if (!editingAssignedProject && projForm.alsoSaveToCatalog) {
        linkedDefId = await saveProjectDefinition(uid, {
          projectCode: projForm.code,
          name: projForm.name,
          projectType: projForm.projectType,
          description: projForm.description,
          defaultSupportModel: projForm.supportModel,
          defaultMonthlyFee: Number(projForm.supportMonthlyFee) || 0,
          defaultContractValue: Number(projForm.contractValue) || 0,
          status: 'Active',
        });
      }

      const savedId = await saveProject(uid, {
        id: editingAssignedProject?.id,
        projectDefId: linkedDefId,
        customerId: customer.id,
        customerName: customer.companyName,
        code: projForm.code,
        name: projForm.name,
        projectType: projForm.projectType,
        supportModel: projForm.supportModel,
        supportMonthlyFee: Number(projForm.supportMonthlyFee) || 0,
        slaResponseHours: Number(projForm.slaResponseHours) || 4,
        contractValue: Number(projForm.contractValue) || 0,
        startDate: projForm.startDate,
        targetDate: projForm.targetDate,
        status: projForm.status,
        progress: Number(projForm.progress) || 0,
        description: projForm.description,
      });
      setSelectedProjectId(savedId);
      setAttachModalOpen(false);
      setSubTab('assigned');
      showNotice(
        editingAssignedProject
          ? `Updated project ${projForm.code} — ${projForm.name}.`
          : `Attached ${projForm.projectType} project ${projForm.code} to ${customer.companyName}.`
      );
    } finally {
      setSavingAttach(false);
    }
  };

  const handleCreateMilestone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject) return;
    await createMilestone(uid, {
      projectId: activeProject.id,
      customerId: activeProject.customerId,
      title: msForm.title,
      deliverables: msForm.deliverables,
      dueDate: msForm.dueDate,
      billingAmount: Number(msForm.billingAmount) || 0,
      status: msForm.status,
    });
    setMsForm({ title: '', deliverables: '', dueDate: todayIso(), billingAmount: '350000', status: 'Pending' });
    setMsModalOpen(false);
  };

  const handleCreateAllocation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProject) return;
    const emp = employees.find((x) => x.id === allocForm.employeeId);
    if (!emp) return;
    await createAllocation(uid, {
      projectId: activeProject.id,
      projectName: activeProject.name,
      employeeId: emp.id,
      employeeName: emp.fullName,
      roleOnProject: allocForm.roleOnProject,
      allocationPct: Number(allocForm.allocationPct) || 50,
      hourlyRate: Number(allocForm.hourlyRate) || emp.hourlyRate,
      startDate: allocForm.startDate,
      endDate: allocForm.endDate,
      status: 'Active',
    });
    setAllocModalOpen(false);
  };

  const handleImportCatalog = async (rows: Record<string, string>[]): Promise<number> => {
    let created = 0;
    for (const row of rows) {
      if (!row.name) continue;
      const pType =
        PROJECT_TYPES.find((t) => t.toLowerCase() === (row.projectType || '').trim().toLowerCase()) ||
        'Cloud';
      const model =
        SUPPORT_MODELS.find((m) => m.toLowerCase() === (row.defaultSupportModel || '').trim().toLowerCase()) ||
        'Managed Cloud Retainer';
      await saveProjectDefinition(uid, {
        projectCode: row.projectCode?.trim() || suggestNextDefCode(projectDefinitions, pType),
        name: row.name.trim(),
        projectType: pType,
        description: row.description || '',
        defaultSupportModel: model,
        defaultMonthlyFee: Number(row.defaultMonthlyFee) || 0,
        defaultContractValue: Number(row.defaultContractValue) || 0,
        status: 'Active',
      });
      created++;
    }
    showNotice(`Imported ${created} project definition(s) into Project List.`);
    return created;
  };

  const handleImportProjects = async (rows: Record<string, string>[]): Promise<number> => {
    let created = 0;
    for (const row of rows) {
      const q = (row.customerCode || row.customerName || '').trim().toLowerCase();
      const cust = customers.find(
        (c) =>
          (c.code || '').toLowerCase() === q ||
          c.companyName.toLowerCase() === q ||
          c.companyName.toLowerCase().includes(q)
      );
      if (!cust || !row.name) continue;
      const pType =
        PROJECT_TYPES.find((t) => t.toLowerCase() === (row.projectType || '').trim().toLowerCase()) ||
        'Cloud';
      const model: SupportModel =
        SUPPORT_MODELS.find((m) => m.toLowerCase() === (row.supportModel || '').toLowerCase()) ||
        'Managed Cloud Retainer';
      await saveProject(uid, {
        customerId: cust.id,
        customerName: cust.companyName,
        code: row.code || `PRJ-${Math.floor(100 + Math.random() * 899)}`,
        name: row.name,
        projectType: pType,
        supportModel: model,
        supportMonthlyFee: Number(row.supportMonthlyFee) || 0,
        slaResponseHours: Number(row.slaResponseHours) || 4,
        contractValue: Number(row.contractValue) || 0,
        startDate: row.startDate || todayIso(),
        targetDate: row.targetDate || '2027-03-31',
        status: 'In Progress',
        progress: Number(row.progress) || 0,
        description: row.description || '',
      });
      created++;
    }
    showNotice(`Imported ${created} customer project attachment(s) in PKR.`);
    return created;
  };

  const handleImportMilestones = async (rows: Record<string, string>[]): Promise<number> => {
    if (!activeProject) return 0;
    let created = 0;
    for (const row of rows) {
      if (!row.title) continue;
      const proj = row.projectCode
        ? projects.find((p) => p.code.toLowerCase() === row.projectCode.trim().toLowerCase()) || activeProject
        : activeProject;
      await createMilestone(uid, {
        projectId: proj.id,
        customerId: proj.customerId,
        title: row.title,
        deliverables: row.deliverables || '',
        dueDate: row.dueDate || todayIso(),
        billingAmount: Number(row.billingAmount) || 0,
        status: 'Pending',
      });
      created++;
    }
    showNotice(`Imported ${created} project milestone(s).`);
    return created;
  };

  const handleImportAllocations = async (rows: Record<string, string>[]): Promise<number> => {
    if (!activeProject) return 0;
    let created = 0;
    for (const row of rows) {
      const empQ = (row.empCode || row.employeeName || '').trim().toLowerCase();
      const emp = employees.find(
        (e) =>
          e.empCode.toLowerCase() === empQ ||
          e.fullName.toLowerCase() === empQ ||
          e.fullName.toLowerCase().includes(empQ)
      );
      if (!emp) continue;
      const proj = row.projectCode
        ? projects.find((p) => p.code.toLowerCase() === row.projectCode.trim().toLowerCase()) || activeProject
        : activeProject;
      await createAllocation(uid, {
        projectId: proj.id,
        projectName: proj.name,
        employeeId: emp.id,
        employeeName: emp.fullName,
        roleOnProject: row.roleOnProject || emp.designation,
        allocationPct: Math.min(100, Math.max(1, Number(row.allocationPct) || 50)),
        hourlyRate: Number(row.hourlyRate) || emp.hourlyRate,
        startDate: row.startDate || todayIso(),
        endDate: row.endDate || '2027-03-31',
        status: 'Active',
      });
      created++;
    }
    showNotice(`Imported ${created} employee allocation(s).`);
    return created;
  };

  const handleBillMilestone = async (ms: Milestone) => {
    if (!activeProject) return;
    const cust = customers.find((c) => c.id === activeProject.customerId);
    if (cust?.status === 'Blacklisted') {
      setErrorMsg(
        `Billing Blocked: ${cust.companyName} is Blacklisted (Service Stopped).${
          cust.blacklistReason ? ` Reason: ${cust.blacklistReason}` : ''
        }`
      );
      return;
    }
    setErrorMsg(null);
    setBusyId(ms.id);
    try {
      await createInvoice(
        uid,
        {
          customerId: activeProject.customerId,
          customerName: activeProject.customerName,
          projectId: activeProject.id,
          milestoneId: ms.id,
          issueDate: todayIso(),
          dueDate: new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10),
          lineItems: [
            {
              description: `${activeProject.code} — ${ms.title}`,
              qty: 1,
              unitPrice: ms.billingAmount,
              total: ms.billingAmount,
            },
          ],
          includePreviousBalance: false,
          previousBalanceAmount: 0,
          discountType: 'Fixed',
          discountValue: 0,
          taxRate: 0,
          notes: `Billed from milestone: ${ms.deliverables || ms.title}`,
          status: 'Sent',
        },
        accounts
      );
      showNotice(`Billed milestone "${ms.title}" to PKR Service Invoice.`);
    } finally {
      setBusyId(null);
    }
  };

  const projectMilestones = activeProject
    ? milestones.filter((m) => m.projectId === activeProject.id)
    : [];
  const projectAllocations = activeProject
    ? allocations.filter((a) => a.projectId === activeProject.id)
    : [];

  const renderTypeTag = (t?: ProjectType) => {
    const resolved: ProjectType = t || 'Cloud';
    const Icon = PROJECT_TYPE_ICONS[resolved] || Cloud;
    return (
      <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 dark:text-slate-300">
        <Icon className="w-3.5 h-3.5 text-slate-400" />
        {resolved}
      </span>
    );
  };

  return (
    <div className="space-y-6">
      {toast && (
        <div className="px-4 py-3 text-sm bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 rounded-lg">
          {toast}
        </div>
      )}
      {errorMsg && !attachModalOpen && (
        <div className="flex items-center justify-between gap-3 px-4 py-3 text-sm bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 rounded-lg">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg(null)} className="text-xs underline shrink-0">
            Dismiss
          </button>
        </div>
      )}

      {/* Top Sub-Navigation & Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg">
          <button
            type="button"
            onClick={() => setSubTab('assigned')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              subTab === 'assigned'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Customer Projects &amp; Delivery ({projects.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('catalog')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              subTab === 'catalog'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Project List / Catalog ({projectDefinitions.length})
          </button>
        </div>

        {permissions.create && (
          <div className="flex flex-wrap items-center gap-2.5">
            {subTab === 'catalog' ? (
              <>
                <button
                  type="button"
                  onClick={() => setImportMode('catalog')}
                  className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5" /> Import Project List CSV
                </button>
                <button
                  type="button"
                  onClick={openCreateDefModal}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap shrink-0"
                >
                  <Plus className="w-4 h-4" />
                  Add Project to List
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setImportMode('projects')}
                  className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5" /> Import CSV
                </button>
                <button
                  type="button"
                  onClick={() => openAttachModal()}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap shrink-0"
                >
                  <Link2 className="w-4 h-4" />
                  Attach Project(s) to Customer
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {/* TAB A: MASTER PROJECT LIST (CATALOG) */}
      {subTab === 'catalog' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={catalogSearch}
                onChange={(e) => setCatalogSearch(e.target.value)}
                placeholder="Search Project ID, name, type, description..."
                className="pl-9 pr-4 py-2 text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg w-80 focus:outline-none focus:ring-2 focus:ring-slate-900 dark:focus:ring-slate-400"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg">
              {(['ALL', ...PROJECT_TYPES] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTypeFilter(t)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    typeFilter === t
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {t === 'ALL' ? 'All Types' : t}
                </button>
              ))}
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-900">
                    <th className="py-3 px-6">Project ID</th>
                    <th className="py-3 px-4">Project Title &amp; Description</th>
                    <th className="py-3 px-4">Type</th>
                    <th className="py-3 px-4">Default Support Model</th>
                    <th className="py-3 px-4 text-right">Monthly / Contract (PKR)</th>
                    <th className="py-3 px-4 text-center">Attached Customers</th>
                    <th className="py-3 px-6 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                  {filteredCatalog.map((def) => {
                    const attachedCount = projects.filter(
                      (p) => p.projectDefId === def.id || p.code === def.projectCode
                    ).length;
                    return (
                      <tr key={def.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="py-3.5 px-6 font-mono text-xs font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                          {def.projectCode}
                        </td>
                        <td className="py-3.5 px-4 max-w-md">
                          <div className="font-medium text-slate-900 dark:text-slate-100">{def.name}</div>
                          {def.description && (
                            <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-2">
                              {def.description}
                            </div>
                          )}
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap">{renderTypeTag(def.projectType)}</td>
                        <td className="py-3.5 px-4 text-xs text-slate-600 dark:text-slate-300">
                          {def.defaultSupportModel}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono tabular-nums text-xs">
                          <div className="font-semibold text-slate-900 dark:text-slate-100">
                            {formatCurrency(def.defaultContractValue)}
                          </div>
                          <div className="text-slate-500">
                            {formatCurrency(def.defaultMonthlyFee)}/mo
                          </div>
                        </td>
                        <td className="py-3.5 px-4 text-center font-mono text-xs">
                          <span className="font-semibold text-slate-800 dark:text-slate-200">
                            {attachedCount}
                          </span>
                        </td>
                        <td className="py-3.5 px-6 text-right">
                          <div className="inline-flex items-center gap-2">
                            {permissions.create && (
                              <button
                                type="button"
                                onClick={() => openAttachModal([def.id])}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                              >
                                <Link2 className="w-3.5 h-3.5" />
                                Attach to Customer
                              </button>
                            )}
                            {permissions.edit && (
                              <button
                                type="button"
                                onClick={() => openEditDefModal(def)}
                                className="p-1.5 rounded text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                                aria-label="Edit project definition"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {permissions.delete && (
                              <button
                                type="button"
                                onClick={() => deleteRecord('projectDefinitions', def.id)}
                                className="p-1.5 rounded text-slate-400 hover:text-red-600"
                                aria-label="Delete project definition"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {filteredCatalog.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-10 px-6 text-center text-sm text-slate-500">
                        No project definitions found. Click &ldquo;Add Project to List&rdquo; to define Desktop, Cloud, Mobile, or Web projects.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB B: CUSTOMER-ATTACHED PROJECTS (MULTIPLE PROJECTS PER CUSTOMER) + MILESTONES & ALLOCATIONS */}
      {subTab === 'assigned' && (
        <div className="space-y-4">
          {/* Customer & Project Type Filters */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2 min-w-[260px]">
                <label className="text-xs font-medium text-slate-500 dark:text-slate-400 shrink-0">Customer:</label>
                <div className="flex-1 min-w-[220px]">
                  <CustomerCombobox
                    compact
                    allowAll
                    allLabel={`All Customers (${projects.length} projects)`}
                    customers={customers}
                    value={customerFilter}
                    onChange={(nextId) => setCustomerFilter(nextId)}
                    projectsCountByCustomer={customers.reduce<Record<string, number>>((acc, c) => {
                      acc[c.id] = projects.filter((p) => p.customerId === c.id).length;
                      return acc;
                    }, {})}
                  />
                </div>
              </div>

              <div className="flex items-center gap-2">
                <label className="text-xs font-medium text-slate-500 dark:text-slate-400">Type:</label>
                <select
                  value={typeFilter}
                  onChange={(e) => setTypeFilter(e.target.value as 'ALL' | ProjectType)}
                  className="px-3 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900"
                >
                  <option value="ALL">All Types</option>
                  {PROJECT_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {customerFilter !== 'ALL' && permissions.create && (
              <button
                type="button"
                onClick={() => openAttachModal([], customerFilter)}
                className="text-xs font-medium text-slate-700 dark:text-slate-200 hover:underline"
              >
                + Attach Another Project to Selected Customer
              </button>
            )}
          </div>

          {/* Split Workspace: Customer-Grouped Project List + Detail Plane */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-200 dark:divide-slate-800 self-start">
              <div className="px-4 py-3 text-xs font-semibold text-slate-500 dark:text-slate-400 flex items-center justify-between">
                <span>Projects by Customer ({filteredAssignedProjects.length})</span>
                <span>{projectsByCustomer.length} Client(s)</span>
              </div>

              {projectsByCustomer.map((group) => (
                <div key={group.customerId} className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  <div className="px-4 py-2 bg-slate-50 dark:bg-slate-800/50 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">
                        {group.customerName}
                      </span>
                    </div>
                    <span className="text-[11px] font-mono text-slate-500 shrink-0">
                      {group.items.length} proj.
                    </span>
                  </div>
                  {group.items.map((p) => {
                    const isSelected = activeProject?.id === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setSelectedProjectId(p.id)}
                        className={`w-full text-left px-4 py-3 transition-colors ${
                          isSelected
                            ? 'bg-slate-900 text-white dark:bg-slate-800'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className={`text-xs font-mono ${isSelected ? 'text-slate-300' : 'text-slate-500'}`}>
                            {p.code} · {p.projectType || 'Cloud'}
                          </span>
                          <span className={`text-xs font-medium ${isSelected ? 'text-emerald-300' : 'text-slate-600 dark:text-slate-300'}`}>
                            {p.status} · {p.progress}%
                          </span>
                        </div>
                        <div className="mt-1 font-medium text-sm truncate">{p.name}</div>
                        <div className={`mt-1 text-xs truncate ${isSelected ? 'text-slate-300' : 'text-slate-500 dark:text-slate-400'}`}>
                          {p.supportModel} · {formatCurrency(p.contractValue)}
                        </div>
                      </button>
                    );
                  })}
                </div>
              ))}

              {filteredAssignedProjects.length === 0 && (
                <div className="p-6 text-xs text-slate-500 text-center">
                  No projects attached for this filter yet.
                </div>
              )}
            </div>

            <div className="lg:col-span-8 space-y-6">
              {activeProject ? (
                <>
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6 space-y-4">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                          <FolderKanban className="w-3.5 h-3.5" />
                          <span className="font-mono font-semibold text-slate-700 dark:text-slate-300">
                            {activeProject.code}
                          </span>
                          <span>·</span>
                          {renderTypeTag(activeProject.projectType)}
                          <span>·</span>
                          <span>{activeProject.customerName}</span>
                        </div>
                        <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100 mt-1">
                          {activeProject.name}
                        </h2>
                        {activeProject.description && (
                          <p className="text-sm text-slate-600 dark:text-slate-300 mt-1.5">
                            {activeProject.description}
                          </p>
                        )}
                      </div>
                      <div className="text-right shrink-0 space-y-1">
                        <div className="text-xs text-slate-500 dark:text-slate-400">Contract Value (PKR)</div>
                        <div className="text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                          {formatCurrency(activeProject.contractValue)}
                        </div>
                        {permissions.edit && (
                          <button
                            type="button"
                            onClick={() => openEditAssignedModal(activeProject)}
                            className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:underline"
                          >
                            <Pencil className="w-3 h-3" /> Edit Project
                          </button>
                        )}
                      </div>
                    </div>

                    {(() => {
                      const activeCust = customers.find((c) => c.id === activeProject.customerId);
                      if (activeCust?.status !== 'Blacklisted') return null;
                      return (
                        <div className="p-3 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-xs text-red-800 dark:text-red-200 flex items-start gap-2">
                          <Ban className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                          <div>
                            <span className="font-semibold">
                              Customer Blacklisted — Service Stopped:
                            </span>{' '}
                            {activeCust.blacklistReason || 'New project billing and attachments are blocked.'}
                          </div>
                        </div>
                      );
                    })()}

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-4 border-t border-slate-200 dark:border-slate-800 text-xs">
                      <div>
                        <div className="text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                          <ShieldCheck className="w-3.5 h-3.5" /> Backend Support Model
                        </div>
                        <div className="mt-1 font-semibold text-slate-900 dark:text-slate-100">
                          {activeProject.supportModel}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-500 dark:text-slate-400">Monthly Retainer &amp; SLA</div>
                        <div className="mt-1 font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                          {formatCurrency(activeProject.supportMonthlyFee)}/mo · {activeProject.slaResponseHours || 4}h SLA
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-500 dark:text-slate-400">Target Delivery Window</div>
                        <div className="mt-1 font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                          {activeProject.startDate || 'TBD'} → {activeProject.targetDate || 'TBD'}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Project Milestones */}
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg">
                    <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <CheckSquare className="w-4 h-4 text-slate-500" />
                        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                          Delivery Milestones ({projectMilestones.length})
                        </h3>
                      </div>
                      {permissions.create && (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setImportMode('milestones')}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                          >
                            <Upload className="w-3 h-3" /> Import CSV
                          </button>
                          <button
                            type="button"
                            onClick={() => setMsModalOpen(true)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                          >
                            <Plus className="w-3.5 h-3.5" /> Add Milestone
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="divide-y divide-slate-200 dark:divide-slate-800">
                      {projectMilestones.map((ms) => (
                        <div key={ms.id} className="px-6 py-3.5 flex flex-wrap items-center justify-between gap-4">
                          <div className="min-w-0">
                            <div className="text-sm font-medium text-slate-900 dark:text-slate-100">{ms.title}</div>
                            <div className="text-xs text-slate-500 dark:text-slate-400">
                              Due {ms.dueDate} · {ms.deliverables || 'Milestone deliverable'}
                            </div>
                          </div>
                          <div className="flex items-center gap-3 shrink-0">
                            <span className="text-sm font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                              {formatCurrency(ms.billingAmount)}
                            </span>
                            {permissions.edit && ms.status !== 'Billed' ? (
                              <select
                                value={ms.status}
                                onChange={(e) =>
                                  updateMilestoneStatus(ms.id, e.target.value as Milestone['status'])
                                }
                                className="text-xs px-2 py-1 border border-slate-200 dark:border-slate-700 rounded-md bg-white dark:bg-slate-950"
                              >
                                <option value="Pending">Pending</option>
                                <option value="In Progress">In Progress</option>
                                <option value="Completed">Completed</option>
                              </select>
                            ) : (
                              <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                                {ms.status}
                              </span>
                            )}

                            {permissions.create && ms.status === 'Completed' && (
                              <button
                                type="button"
                                disabled={busyId === ms.id}
                                onClick={() => handleBillMilestone(ms)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap"
                              >
                                <Receipt className="w-3.5 h-3.5" />
                                {busyId === ms.id ? 'Billing...' : 'Bill to Invoice'}
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                      {projectMilestones.length === 0 && (
                        <div className="p-6 text-xs text-slate-500">No milestones created for this project yet.</div>
                      )}
                    </div>
                  </div>

                  {/* Employee Resource Allocation */}
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg">
                    <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Users className="w-4 h-4 text-slate-500" />
                        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                          Employee Resource Allocation ({projectAllocations.length})
                        </h3>
                      </div>
                      {permissions.create && (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setImportMode('allocations')}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                          >
                            <Upload className="w-3 h-3" /> Import CSV
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setAllocForm((f) => ({ ...f, employeeId: employees[0]?.id || '' }));
                              setAllocModalOpen(true);
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                          >
                            <Plus className="w-3.5 h-3.5" /> Allocate Engineer
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                            <th className="py-2.5 px-6">Employee</th>
                            <th className="py-2.5 px-4">Project Role</th>
                            <th className="py-2.5 px-4 text-right">Allocation</th>
                            <th className="py-2.5 px-4 text-right">Total Load</th>
                            <th className="py-2.5 px-6 text-right">Billable Rate (PKR/hr)</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                          {projectAllocations.map((al) => {
                            const totalLoad = allocations
                              .filter((x) => x.employeeId === al.employeeId && x.status === 'Active')
                              .reduce((s, x) => s + x.allocationPct, 0);
                            return (
                              <tr key={al.id}>
                                <td className="py-3 px-6 font-medium text-slate-900 dark:text-slate-100">
                                  {al.employeeName}
                                </td>
                                <td className="py-3 px-4 text-slate-600 dark:text-slate-300">{al.roleOnProject}</td>
                                <td className="py-3 px-4 text-right font-mono tabular-nums">{al.allocationPct}%</td>
                                <td className="py-3 px-4 text-right font-mono tabular-nums">
                                  <span className={totalLoad > 100 ? 'text-red-600 font-semibold' : 'text-slate-600 dark:text-slate-300'}>
                                    {totalLoad}%
                                  </span>
                                </td>
                                <td className="py-3 px-6 text-right font-mono tabular-nums">
                                  {formatCurrency(al.hourlyRate || 0)}/hr
                                </td>
                              </tr>
                            );
                          })}
                          {projectAllocations.length === 0 && (
                            <tr>
                              <td colSpan={5} className="py-6 px-6 text-xs text-slate-500">
                                No employees allocated to this project yet.
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </>
              ) : (
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-12 text-center text-sm text-slate-500">
                  Select a customer project or attach projects from the Project List to manage milestones and allocations.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Define / Edit Project in Master Project List Modal */}
      {defModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-xl w-full p-6 space-y-5">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-lg font-semibold">
                {editingDef ? `Edit Project — ${editingDef.projectCode}` : 'Define Project in Master List'}
              </h3>
              <button type="button" onClick={() => setDefModalOpen(false)}>
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveProjectDef} className="space-y-4 text-sm">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Project ID *
                  </label>
                  <input
                    required
                    value={defForm.projectCode}
                    onChange={(e) => setDefForm({ ...defForm, projectCode: e.target.value })}
                    placeholder="PRJ-DSK-01"
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Project Type (Platform) *
                  </label>
                  <select
                    value={defForm.projectType}
                    onChange={(e) => {
                      const nextType = e.target.value as ProjectType;
                      setDefForm((prev) => ({
                        ...prev,
                        projectType: nextType,
                        projectCode: editingDef
                          ? prev.projectCode
                          : suggestNextDefCode(projectDefinitions, nextType),
                      }));
                    }}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  >
                    {PROJECT_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Project Name *
                  </label>
                  <input
                    required
                    value={defForm.name}
                    onChange={(e) => setDefForm({ ...defForm, name: e.target.value })}
                    placeholder="e.g. PowerERP Desktop Accounting Suite"
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Default Support Model *
                  </label>
                  <select
                    value={defForm.defaultSupportModel}
                    onChange={(e) =>
                      setDefForm({ ...defForm, defaultSupportModel: e.target.value as SupportModel })
                    }
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  >
                    {SUPPORT_MODELS.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Status
                  </label>
                  <select
                    value={defForm.status}
                    onChange={(e) =>
                      setDefForm({ ...defForm, status: e.target.value as 'Active' | 'Archived' })
                    }
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  >
                    <option value="Active">Active</option>
                    <option value="Archived">Archived</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Default Contract Value (PKR)
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={defForm.defaultContractValue}
                    onChange={(e) => setDefForm({ ...defForm, defaultContractValue: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Default Monthly Support Fee (PKR)
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={defForm.defaultMonthlyFee}
                    onChange={(e) => setDefForm({ ...defForm, defaultMonthlyFee: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Description *
                </label>
                <textarea
                  required
                  rows={3}
                  value={defForm.description}
                  onChange={(e) => setDefForm({ ...defForm, description: e.target.value })}
                  placeholder="Describe architecture, deliverables, Desktop/Cloud/Mobile target platforms..."
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                />
              </div>

              <div className="flex justify-end gap-3 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setDefModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900"
                >
                  {editingDef ? 'Save Changes' : 'Save to Project List'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Attach Multiple Projects from List OR Custom Project Modal */}
      {attachModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-2xl w-full max-h-[92vh] overflow-y-auto p-6 space-y-5">
            {errorMsg && (
              <div className="p-2.5 text-xs bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 rounded-lg">
                {errorMsg}
              </div>
            )}
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-lg font-semibold">
                {editingAssignedProject
                  ? `Edit Customer Project — ${editingAssignedProject.code}`
                  : 'Attach Project(s) to Customer (PKR)'}
              </h3>
              <button type="button" onClick={() => setAttachModalOpen(false)}>
                <X className="w-4 h-4" />
              </button>
            </div>

            {!editingAssignedProject && (
              <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg w-fit">
                <button
                  type="button"
                  onClick={() => setAttachMode('fromList')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                    attachMode === 'fromList'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Select from Project List ({projectDefinitions.length})
                </button>
                <button
                  type="button"
                  onClick={() => setAttachMode('custom')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                    attachMode === 'custom'
                      ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  New Custom Project
                </button>
              </div>
            )}

            {attachMode === 'fromList' && !editingAssignedProject ? (
              <form onSubmit={handleAttachFromList} className="space-y-4 text-sm">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-3">
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Target Customer Account (COA) * — One customer can have multiple projects
                    </label>
                    <CustomerCombobox
                      required
                      customers={customers}
                      value={attachCustomerId}
                      onChange={(nextId) => {
                        setAttachCustomerId(nextId);
                        setErrorMsg(null);
                      }}
                      projectsCountByCustomer={customers.reduce<Record<string, number>>((acc, c) => {
                        acc[c.id] = projects.filter((p) => p.customerId === c.id).length;
                        return acc;
                      }, {})}
                      placeholder="Select target customer account..."
                    />
                  </div>
                  {(() => {
                    const targetCust = customers.find((c) => c.id === attachCustomerId);
                    if (targetCust?.status !== 'Blacklisted') return null;
                    return (
                      <div className="sm:col-span-3 p-3 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-xs text-red-800 dark:text-red-200 flex items-start gap-2">
                        <Ban className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                        <div>
                          <div className="font-semibold">
                            Service Stopped — {targetCust.companyName} is Blacklisted
                          </div>
                          <div>
                            Reason: {targetCust.blacklistReason || 'Service suspended by administrator.'}
                          </div>
                        </div>
                      </div>
                    );
                  })()}

                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Start Date
                    </label>
                    <input
                      type="date"
                      value={attachStartDate}
                      onChange={(e) => setAttachStartDate(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Target Delivery Date
                    </label>
                    <input
                      type="date"
                      value={attachTargetDate}
                      onChange={(e) => setAttachTargetDate(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Filter Project List
                    </label>
                    <input
                      value={attachSearch}
                      onChange={(e) => setAttachSearch(e.target.value)}
                      placeholder="Search ID, Desktop, Cloud..."
                      className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 text-xs"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span>Select one or multiple projects to attach ({selectedDefIds.length} selected)</span>
                    {selectedDefIds.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setSelectedDefIds([])}
                        className="text-slate-700 dark:text-slate-300 hover:underline"
                      >
                        Clear selection
                      </button>
                    )}
                  </div>
                  <div className="max-h-64 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-200 dark:divide-slate-800">
                    {projectDefinitions
                      .filter((d) => {
                        if (!attachSearch.trim()) return true;
                        const q = attachSearch.toLowerCase();
                        return (
                          d.projectCode.toLowerCase().includes(q) ||
                          d.name.toLowerCase().includes(q) ||
                          d.projectType.toLowerCase().includes(q)
                        );
                      })
                      .map((def) => {
                        const checked = selectedDefIds.includes(def.id);
                        const alreadyAttached = projects.some(
                          (p) =>
                            p.customerId === attachCustomerId &&
                            (p.projectDefId === def.id || p.code === def.projectCode)
                        );
                        return (
                          <button
                            key={def.id}
                            type="button"
                            onClick={() =>
                              setSelectedDefIds((prev) =>
                                prev.includes(def.id)
                                  ? prev.filter((id) => id !== def.id)
                                  : [...prev, def.id]
                              )
                            }
                            className={`w-full text-left px-4 py-3 flex items-start justify-between gap-3 transition-colors ${
                              checked
                                ? 'bg-slate-900/5 dark:bg-slate-800/70'
                                : 'hover:bg-slate-50 dark:hover:bg-slate-800/30'
                            }`}
                          >
                            <div className="flex items-start gap-3 min-w-0">
                              <span
                                className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                                  checked
                                    ? 'bg-slate-900 border-slate-900 text-white dark:bg-slate-100 dark:border-slate-100 dark:text-slate-900'
                                    : 'border-slate-300 dark:border-slate-600'
                                }`}
                              >
                                {checked && <Check className="w-3 h-3" />}
                              </span>
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2 text-xs">
                                  <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                                    {def.projectCode}
                                  </span>
                                  <span>·</span>
                                  {renderTypeTag(def.projectType)}
                                  {alreadyAttached && (
                                    <span className="text-[11px] font-medium text-amber-700 dark:text-amber-400">
                                      (Already attached to customer)
                                    </span>
                                  )}
                                </div>
                                <div className="font-medium text-sm text-slate-900 dark:text-slate-100 mt-0.5">
                                  {def.name}
                                </div>
                                {def.description && (
                                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 line-clamp-1">
                                    {def.description}
                                  </div>
                                )}
                              </div>
                            </div>
                            <div className="text-right font-mono tabular-nums text-xs shrink-0">
                              <div className="font-semibold text-slate-900 dark:text-slate-100">
                                {formatCurrency(def.defaultContractValue)}
                              </div>
                              <div className="text-slate-500">
                                {formatCurrency(def.defaultMonthlyFee)}/mo
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    {projectDefinitions.length === 0 && (
                      <div className="p-6 text-center text-xs text-slate-500">
                        Project List is empty. Define projects in Project List tab first or switch to New Custom Project.
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex justify-end gap-3 pt-3 border-t border-slate-200 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => setAttachModalOpen(false)}
                    className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={
                      savingAttach ||
                      selectedDefIds.length === 0 ||
                      customers.find((c) => c.id === attachCustomerId)?.status === 'Blacklisted'
                    }
                    className="px-4 py-2 rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 disabled:opacity-50"
                  >
                    {savingAttach
                      ? 'Attaching...'
                      : `Attach ${selectedDefIds.length || ''} Project(s) to Customer`}
                  </button>
                </div>
              </form>
            ) : (
              <form onSubmit={handleSaveCustomOrEditedProject} className="space-y-4 text-sm">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Customer Account (COA) *
                    </label>
                    <CustomerCombobox
                      required
                      disabled={Boolean(editingAssignedProject)}
                      customers={customers}
                      value={projForm.customerId}
                      onChange={(nextId) => {
                        setProjForm({ ...projForm, customerId: nextId });
                        setErrorMsg(null);
                      }}
                      placeholder="Select customer account..."
                    />
                  </div>
                  {!editingAssignedProject &&
                    customers.find((c) => c.id === projForm.customerId)?.status === 'Blacklisted' && (
                      <div className="sm:col-span-2 p-3 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-xs text-red-800 dark:text-red-200 flex items-start gap-2">
                        <Ban className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                        <div>
                          <div className="font-semibold">Service Stopped — Selected Customer is Blacklisted</div>
                          <div>
                            Reason:{' '}
                            {customers.find((c) => c.id === projForm.customerId)?.blacklistReason ||
                              'Suspended by administrator.'}
                          </div>
                        </div>
                      </div>
                    )}
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Project ID *
                    </label>
                    <input
                      required
                      disabled={Boolean(editingAssignedProject)}
                      value={projForm.code}
                      onChange={(e) => setProjForm({ ...projForm, code: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono disabled:opacity-60"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Project Name *
                    </label>
                    <input
                      required
                      value={projForm.name}
                      onChange={(e) => setProjForm({ ...projForm, name: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Project Type (Desktop / Cloud / Mobile / etc.) *
                    </label>
                    <select
                      value={projForm.projectType}
                      onChange={(e) => setProjForm({ ...projForm, projectType: e.target.value as ProjectType })}
                      className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                    >
                      {PROJECT_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Backend Support Model *
                    </label>
                    <select
                      value={projForm.supportModel}
                      onChange={(e) => setProjForm({ ...projForm, supportModel: e.target.value as SupportModel })}
                      className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                    >
                      {SUPPORT_MODELS.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Monthly Support Fee (PKR)
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={projForm.supportMonthlyFee}
                      onChange={(e) => setProjForm({ ...projForm, supportMonthlyFee: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Contract Value (PKR)
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={projForm.contractValue}
                      onChange={(e) => setProjForm({ ...projForm, contractValue: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Status &amp; Progress (%)
                    </label>
                    <div className="flex gap-2">
                      <select
                        value={projForm.status}
                        onChange={(e) =>
                          setProjForm({ ...projForm, status: e.target.value as Project['status'] })
                        }
                        className="flex-1 px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                      >
                        <option value="Planning">Planning</option>
                        <option value="In Progress">In Progress</option>
                        <option value="UAT">UAT</option>
                        <option value="Completed">Completed</option>
                        <option value="On Hold">On Hold</option>
                      </select>
                      <input
                        type="number"
                        min="0"
                        max="100"
                        value={projForm.progress}
                        onChange={(e) => setProjForm({ ...projForm, progress: e.target.value })}
                        className="w-20 px-2.5 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono text-right"
                      />
                    </div>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Project Description
                  </label>
                  <textarea
                    rows={2}
                    value={projForm.description}
                    onChange={(e) => setProjForm({ ...projForm, description: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  />
                </div>

                {!editingAssignedProject && (
                  <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={projForm.alsoSaveToCatalog}
                      onChange={(e) => setProjForm({ ...projForm, alsoSaveToCatalog: e.target.checked })}
                      className="rounded border-slate-300"
                    />
                    Also add this project to the Master Project List for reuse with other customers
                  </label>
                )}

                <div className="flex justify-end gap-3 pt-3 border-t border-slate-200 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => setAttachModalOpen(false)}
                    className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={
                      savingAttach ||
                      (!editingAssignedProject &&
                        customers.find((c) => c.id === projForm.customerId)?.status === 'Blacklisted')
                    }
                    className="px-4 py-2 rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 disabled:opacity-50"
                  >
                    {savingAttach ? 'Saving...' : 'Save Project'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Add Milestone Modal */}
      {msModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold">Add Project Milestone (PKR)</h3>
              <button type="button" onClick={() => setMsModalOpen(false)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateMilestone} className="space-y-4 text-sm">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Title *</label>
                <input
                  required
                  value={msForm.title}
                  onChange={(e) => setMsForm({ ...msForm, title: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Deliverables</label>
                <input
                  value={msForm.deliverables}
                  onChange={(e) => setMsForm({ ...msForm, deliverables: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Due Date *</label>
                  <input
                    required
                    type="date"
                    value={msForm.dueDate}
                    onChange={(e) => setMsForm({ ...msForm, dueDate: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Billing Amount (PKR) *</label>
                  <input
                    required
                    type="number"
                    min="0"
                    value={msForm.billingAmount}
                    onChange={(e) => setMsForm({ ...msForm, billingAmount: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono tabular-nums"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <button type="button" onClick={() => setMsModalOpen(false)} className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700">
                  Cancel
                </button>
                <button type="submit" className="px-4 py-2 rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900">
                  Add Milestone
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Allocate Employee Modal */}
      {allocModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold">Allocate Employee Resource (PKR)</h3>
              <button type="button" onClick={() => setAllocModalOpen(false)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateAllocation} className="space-y-4 text-sm">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Employee *</label>
                <select
                  required
                  value={allocForm.employeeId}
                  onChange={(e) => setAllocForm({ ...allocForm, employeeId: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                >
                  {employees.map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.fullName} ({emp.designation})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Role on Project *</label>
                <input
                  required
                  value={allocForm.roleOnProject}
                  onChange={(e) => setAllocForm({ ...allocForm, roleOnProject: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Allocation %</label>
                  <input
                    required
                    type="number"
                    min="5"
                    max="100"
                    value={allocForm.allocationPct}
                    onChange={(e) => setAllocForm({ ...allocForm, allocationPct: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Billable Rate (PKR/hr)</label>
                  <input
                    type="number"
                    min="0"
                    value={allocForm.hourlyRate}
                    onChange={(e) => setAllocForm({ ...allocForm, hourlyRate: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono tabular-nums"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <button type="button" onClick={() => setAllocModalOpen(false)} className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700">
                  Cancel
                </button>
                <button type="submit" className="px-4 py-2 rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900">
                  Assign Resource
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CSV Import Modals */}
      <CsvImportModal
        open={importMode === 'catalog'}
        title="Import Master Project List (PKR)"
        description="Import reusable projects with projectCode, name, projectType (Desktop/Cloud/Mobile/Web/Hybrid/API & Backend), description, and PKR defaults."
        headers={['projectCode', 'name', 'projectType', 'description', 'defaultSupportModel', 'defaultMonthlyFee', 'defaultContractValue']}
        sampleFilename="powercrm-project-list-template.csv"
        sampleRows={[
          ['PRJ-DSK-07', 'PowerPOS Desktop Cashier Client', 'Desktop', 'Offline-capable retail billing desktop client', 'Standard Business Hours', '45000', '950000'],
          ['PRJ-MOB-08', 'Executive Approval Mobile App', 'Mobile', 'iOS & Android invoice & payroll approval app', 'Managed Cloud Retainer', '60000', '1150000'],
        ]}
        onClose={() => setImportMode(null)}
        onImport={handleImportCatalog}
      />
      <CsvImportModal
        open={importMode === 'projects'}
        title="Import Customer Project Attachments (PKR)"
        description="Bulk attach projects to COA Customer accounts using customerCode (e.g. 01-002-0001) or customerName."
        headers={['customerCode', 'customerName', 'code', 'name', 'projectType', 'supportModel', 'supportMonthlyFee', 'contractValue', 'description']}
        sampleFilename="powercrm-projects-template.csv"
        sampleRows={[
          ['01-002-0001', 'Crescent Logistics (Pvt) Ltd', 'PRJ-CLG-05', 'Warehouse RFID Desktop Suite', 'Desktop', 'Managed Cloud Retainer', '85000', '1650000', 'Desktop warehouse RFID scanner station'],
        ]}
        onClose={() => setImportMode(null)}
        onImport={handleImportProjects}
      />
      <CsvImportModal
        open={importMode === 'milestones'}
        title="Import Project Milestones (PKR)"
        description="Import billable delivery milestones for the selected project or specified projectCode."
        headers={['projectCode', 'title', 'deliverables', 'dueDate', 'billingAmount']}
        sampleFilename="powercrm-milestones-template.csv"
        sampleRows={[
          [activeProject?.code || 'PRJ-CLD-02', 'M4: Annual Reconciliation Archive', 'Automated closing export module', todayIso(), '450000'],
        ]}
        onClose={() => setImportMode(null)}
        onImport={handleImportMilestones}
      />
      <CsvImportModal
        open={importMode === 'allocations'}
        title="Import Employee Resource Allocations (PKR/hr)"
        description="Import engineer project allocations matched by empCode (e.g. EMP-104) or employeeName."
        headers={['projectCode', 'empCode', 'employeeName', 'roleOnProject', 'allocationPct', 'hourlyRate']}
        sampleFilename="powercrm-allocations-template.csv"
        sampleRows={[
          [activeProject?.code || 'PRJ-CLD-02', 'EMP-104', 'Omar Farooq', 'Backend API Integration', '40', '3200'],
        ]}
        onClose={() => setImportMode(null)}
        onImport={handleImportAllocations}
      />
    </div>
  );
};
