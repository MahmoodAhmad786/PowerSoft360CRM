import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Ban,
  Building2,
  CheckCircle2,
  Copy,
  Edit3,
  FileCheck2,
  FilePlus2,
  FileText,
  FolderPlus,
  History,
  ImagePlus,
  Landmark,
  Layers,
  Plus,
  Printer,
  Receipt,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  Account,
  Agreement,
  AgreementStatus,
  CompanyBankAccount,
  CompanyProfile,
  Customer,
  formatCurrency,
  InvoiceBankAccountInfo,
  ModuleKey,
  ModulePermissions,
  Project,
  Proposal,
  ProposalDraftTemplate,
  ProposalLineItem,
  ProposalRevisionSnapshot,
  ProposalStatus,
  ProposalType,
  todayIso,
} from '../../types/cms';
import {
  computeProposalFinancials,
  convertProposalToAgreement,
  createAdvanceInvoiceFromAgreement,
  createProjectFromAgreement,
  deleteProposalDraft,
  deleteRecord,
  saveProposal,
  saveProposalDraft,
  updateAgreementStatus,
  updateProposalStatus,
} from '../../services/cmsActions';
import { compressLogoFileToDataUrl } from '../../utils/logoImage';
import { PowersoftLogo, useCompanyBranding } from '../PrintTemplates';
import { ProposalPrintModal } from '../ProposalPrintModal';

interface ProposalsViewProps {
  uid: string;
  actorName: string;
  proposals: Proposal[];
  proposalDrafts: ProposalDraftTemplate[];
  agreements: Agreement[];
  customers: Customer[];
  projects: Project[];
  accounts: Account[];
  bankAccounts: CompanyBankAccount[];
  companyProfile?: CompanyProfile | null;
  permissions: ModulePermissions;
  agreementPermissions?: ModulePermissions;
  initialTab?: 'proposals' | 'drafts' | 'agreements';
  onNavigateModule: (mod: ModuleKey) => void;
}

const PROPOSAL_TYPES: ProposalType[] = [
  'Desktop Application',
  'Cloud Application',
  'Application Extension',
];

function addDaysIso(baseIso: string, days: number): string {
  const d = new Date(baseIso || todayIso());
  if (Number.isNaN(d.getTime())) return todayIso();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

function statusTone(status: ProposalStatus | AgreementStatus): string {
  switch (status) {
    case 'Approved':
    case 'Converted':
    case 'Active Signed':
    case 'Completed':
      return 'text-emerald-700 dark:text-emerald-400';
    case 'Sent':
    case 'Pending Signature':
      return 'text-sky-700 dark:text-sky-400';
    case 'Revision Requested':
      return 'text-amber-700 dark:text-amber-400';
    case 'Rejected':
    case 'Terminated':
      return 'text-red-700 dark:text-red-400';
    default:
      return 'text-slate-600 dark:text-slate-400';
  }
}

export const ProposalsView: React.FC<ProposalsViewProps> = ({
  uid,
  actorName,
  proposals,
  proposalDrafts,
  agreements,
  customers,
  projects,
  accounts,
  bankAccounts,
  companyProfile,
  permissions,
  agreementPermissions,
  initialTab,
  onNavigateModule,
}) => {
  const agrPerms = agreementPermissions || permissions;
  const resolvedDefaultTab: 'proposals' | 'drafts' | 'agreements' =
    initialTab && ((initialTab === 'agreements' && agrPerms.view) || (initialTab !== 'agreements' && permissions.view))
      ? initialTab
      : !permissions.view && agrPerms.view
        ? 'agreements'
        : 'proposals';
  const [tab, setTab] = useState<'proposals' | 'drafts' | 'agreements'>(resolvedDefaultTab);

  useEffect(() => {
    if (initialTab === 'agreements' && agrPerms.view) {
      setTab('agreements');
    } else if (!permissions.view && agrPerms.view && tab !== 'agreements') {
      setTab('agreements');
    } else if (!agrPerms.view && permissions.view && tab === 'agreements') {
      setTab('proposals');
    }
  }, [initialTab, permissions.view, agrPerms.view, tab]);
  const [typeFilter, setTypeFilter] = useState<'ALL' | ProposalType>('ALL');
  const [search, setSearch] = useState('');
  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Proposal Builder Modal
  const [builderOpen, setBuilderOpen] = useState(false);
  const [editingProposal, setEditingProposal] = useState<Proposal | null>(null);
  const [propForm, setPropForm] = useState({
    proposalNumber: '',
    proposalType: 'Desktop Application' as ProposalType,
    title: '',
    proposalDate: todayIso(),
    validUntil: addDaysIso(todayIso(), 30),
    customerSource: 'existing' as 'existing' | 'manual',
    customerId: '',
    customerName: '',
    customerAddress: '',
    customerEmail: '',
    customerPhone: '',
    contactPerson: '',
    contactDesignation: '',
    customerLogoUrl: '',
    existingProjectId: '',
    sourceDraftId: '',
    sourceDraftName: '',
    scopeSummary: '',
    deliverables: '',
    deploymentTimeframe: '6–8 Weeks',
    estimatedStartDate: '',
    estimatedGoLiveDate: '',
    lineItems: [
      { id: 'li_1', title: 'Core Software Implementation', description: '', qty: 1, unitPrice: 500000, total: 500000 },
    ] as ProposalLineItem[],
    gstEnabled: false,
    gstRate: 16,
    whtEnabled: false,
    whtRate: 4,
    whtMode: 'Deduct' as 'Add' | 'Deduct',
    paymentTerms: '',
    termsAndConditions: '',
    showBankAccounts: false,
    selectedBankIds: [] as string[],
    status: 'Draft' as ProposalStatus,
    changeNote: '',
    alsoSaveAsDraft: false,
    newDraftName: '',
    newDraftVersionLabel: 'v1.0 Latest',
  });

  // Master Draft Modal
  const [draftModalOpen, setDraftModalOpen] = useState(false);
  const [editingDraft, setEditingDraft] = useState<ProposalDraftTemplate | null>(null);
  const [draftForm, setDraftForm] = useState({
    draftName: '',
    proposalType: 'Desktop Application' as ProposalType,
    versionLabel: 'v1.0 Latest',
    titleTemplate: '',
    scopeSummary: '',
    deliverables: '',
    deploymentTimeframe: '6–8 Weeks',
    paymentTerms: '',
    termsAndConditions: '',
    agreementLegalClauses: '',
    defaultLineItems: [
      { id: 'li_1', title: 'Core Module Implementation', description: '', qty: 1, unitPrice: 500000, total: 500000 },
    ] as ProposalLineItem[],
    defaultGstEnabled: false,
    defaultGstRate: 16,
    defaultWhtEnabled: false,
    defaultWhtRate: 4,
    isDefault: false,
  });

  // History Modal
  const [historyProposal, setHistoryProposal] = useState<Proposal | null>(null);

  // Convert to Agreement Modal
  const [convertTarget, setConvertTarget] = useState<Proposal | null>(null);
  const [convertForm, setConvertForm] = useState({
    agreementNumber: '',
    agreementDate: todayIso(),
    effectiveDate: todayIso(),
    legalClauses: '',
    companySignerName: actorName || 'Authorized Director',
    companySignerTitle: 'Managing Director',
    clientSignerName: '',
    clientSignerDesignation: '',
  });

  // Agreement Status / Signer Edit Modal
  const [editAgreement, setEditAgreement] = useState<Agreement | null>(null);
  const [agrStatusForm, setAgrStatusForm] = useState({
    status: 'Pending Signature' as AgreementStatus,
    companySignerName: '',
    companySignerTitle: '',
    clientSignerName: '',
    clientSignerDesignation: '',
  });

  // Advance Invoice Modal from Agreement
  const [advInvAgreement, setAdvInvAgreement] = useState<Agreement | null>(null);
  const [advPct, setAdvPct] = useState('50');
  const [advDueDate, setAdvDueDate] = useState(addDaysIso(todayIso(), 14));

  // Print Preview Modal
  const [printTarget, setPrintTarget] = useState<
    | { mode: 'proposal'; proposal: Proposal; revisionSnapshot?: ProposalRevisionSnapshot }
    | { mode: 'agreement'; agreement: Agreement }
    | null
  >(null);

  const [branding] = useCompanyBranding(companyProfile);

  const showNotice = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 5000);
  };

  const activeBankAccounts = useMemo(
    () => bankAccounts.filter((b) => b.status === 'Active'),
    [bankAccounts]
  );

  const sortedProposals = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...proposals]
      .filter((p) => (typeFilter === 'ALL' ? true : p.proposalType === typeFilter))
      .filter((p) => {
        if (!q) return true;
        return (
          p.proposalNumber.toLowerCase().includes(q) ||
          p.title.toLowerCase().includes(q) ||
          p.customerName.toLowerCase().includes(q) ||
          p.contactPerson.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => (b.proposalDate || '').localeCompare(a.proposalDate || ''));
  }, [proposals, typeFilter, search]);

  const sortedDrafts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...proposalDrafts]
      .filter((d) => (typeFilter === 'ALL' ? true : d.proposalType === typeFilter))
      .filter((d) => {
        if (!q) return true;
        return (
          d.draftName.toLowerCase().includes(q) ||
          d.titleTemplate.toLowerCase().includes(q) ||
          d.proposalType.toLowerCase().includes(q)
        );
      });
  }, [proposalDrafts, typeFilter, search]);

  const sortedAgreements = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...agreements]
      .filter((a) => (typeFilter === 'ALL' ? true : a.proposalType === typeFilter))
      .filter((a) => {
        if (!q) return true;
        return (
          a.agreementNumber.toLowerCase().includes(q) ||
          a.proposalNumber.toLowerCase().includes(q) ||
          a.title.toLowerCase().includes(q) ||
          a.customerName.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => (b.agreementDate || '').localeCompare(a.agreementDate || ''));
  }, [agreements, typeFilter, search]);

  const kpiStats = useMemo(() => {
    const totalValue = proposals
      .filter((p) => p.status !== 'Rejected')
      .reduce((s, p) => s + (p.totalAmount || 0), 0);
    const approvedReady = proposals.filter((p) => p.status === 'Approved').length;
    const activeAgreements = agreements.filter(
      (a) => a.status === 'Active Signed' || a.status === 'Pending Signature'
    ).length;
    return {
      totalProposals: proposals.length,
      totalValue,
      approvedReady,
      activeAgreements,
    };
  }, [proposals, agreements]);

  const liveCalc = useMemo(
    () =>
      computeProposalFinancials({
        lineItems: propForm.lineItems,
        gstEnabled: propForm.gstEnabled,
        gstRate: propForm.gstRate,
        whtEnabled: propForm.whtEnabled,
        whtRate: propForm.whtRate,
        whtMode: propForm.whtMode,
      }),
    [propForm.lineItems, propForm.gstEnabled, propForm.gstRate, propForm.whtEnabled, propForm.whtRate, propForm.whtMode]
  );

  const applyDraftToProposalForm = (draft: ProposalDraftTemplate) => {
    setPropForm((prev) => ({
      ...prev,
      proposalType: draft.proposalType,
      sourceDraftId: draft.id,
      sourceDraftName: `${draft.draftName} (${draft.versionLabel})`,
      title: draft.titleTemplate,
      scopeSummary: draft.scopeSummary,
      deliverables: draft.deliverables,
      deploymentTimeframe: draft.deploymentTimeframe,
      paymentTerms: draft.paymentTerms,
      termsAndConditions: draft.termsAndConditions,
      lineItems: draft.defaultLineItems.map((li, i) => ({
        ...li,
        id: li.id || `li_${Date.now()}_${i}`,
      })),
      gstEnabled: draft.defaultGstEnabled,
      gstRate: draft.defaultGstRate,
      whtEnabled: draft.defaultWhtEnabled,
      whtRate: draft.defaultWhtRate,
    }));
  };

  const applyExistingCustomerToForm = (custId: string) => {
    const c = customers.find((x) => x.id === custId);
    if (!c) return;
    setPropForm((prev) => ({
      ...prev,
      customerSource: 'existing',
      customerId: c.id,
      customerName: c.companyName,
      customerAddress: c.address || '',
      customerEmail: c.email || '',
      customerPhone: c.phone || c.mobile || '',
      contactPerson: c.contactPerson || '',
      contactDesignation: c.contactDesignation || '',
      customerLogoUrl: c.logoUrl || '',
    }));
  };

  const openNewProposalModal = (presetDraft?: ProposalDraftTemplate) => {
    setEditingProposal(null);
    setErrorMsg(null);
    const defaultDraft =
      presetDraft ||
      proposalDrafts.find((d) => d.proposalType === 'Desktop Application') ||
      proposalDrafts[0];
    const defaultCust = customers[0];
    const defaultBankIds = activeBankAccounts.filter((b) => b.isDefault).slice(0, 2).map((b) => b.id);

    setPropForm({
      proposalNumber: `PROP-${new Date().getFullYear()}-${String(proposals.length + 101).padStart(4, '0')}`,
      proposalType: defaultDraft?.proposalType || 'Desktop Application',
      title: defaultDraft?.titleTemplate || '',
      proposalDate: todayIso(),
      validUntil: addDaysIso(todayIso(), 30),
      customerSource: defaultCust ? 'existing' : 'manual',
      customerId: defaultCust?.id || '',
      customerName: defaultCust?.companyName || '',
      customerAddress: defaultCust?.address || '',
      customerEmail: defaultCust?.email || '',
      customerPhone: defaultCust?.phone || defaultCust?.mobile || '',
      contactPerson: defaultCust?.contactPerson || '',
      contactDesignation: defaultCust?.contactDesignation || '',
      customerLogoUrl: defaultCust?.logoUrl || '',
      existingProjectId: '',
      sourceDraftId: defaultDraft?.id || '',
      sourceDraftName: defaultDraft ? `${defaultDraft.draftName} (${defaultDraft.versionLabel})` : '',
      scopeSummary: defaultDraft?.scopeSummary || '',
      deliverables: defaultDraft?.deliverables || '',
      deploymentTimeframe: defaultDraft?.deploymentTimeframe || '6–8 Weeks',
      estimatedStartDate: todayIso(),
      estimatedGoLiveDate: addDaysIso(todayIso(), 45),
      lineItems: defaultDraft
        ? defaultDraft.defaultLineItems.map((li, i) => ({ ...li, id: li.id || `li_${i}` }))
        : [{ id: 'li_1', title: 'Application Implementation', description: '', qty: 1, unitPrice: 500000, total: 500000 }],
      gstEnabled: defaultDraft?.defaultGstEnabled ?? false,
      gstRate: defaultDraft?.defaultGstRate ?? 16,
      whtEnabled: defaultDraft?.defaultWhtEnabled ?? false,
      whtRate: defaultDraft?.defaultWhtRate ?? 4,
      whtMode: 'Deduct',
      paymentTerms:
        defaultDraft?.paymentTerms ||
        '• 40% Advance upon agreement\n• 30% Upon UAT delivery\n• 30% Upon Go-Live',
      termsAndConditions:
        defaultDraft?.termsAndConditions ||
        '1. Valid for 30 days.\n2. Out-of-scope customizations billed via Extension Proposal.',
      showBankAccounts: defaultBankIds.length > 0,
      selectedBankIds: defaultBankIds,
      status: 'Draft',
      changeNote: '',
      alsoSaveAsDraft: false,
      newDraftName: '',
      newDraftVersionLabel: 'v1.0 Latest',
    });
    setBuilderOpen(true);
  };

  const openEditProposalModal = (
    p: Proposal,
    restoreRevision?: ProposalRevisionSnapshot
  ) => {
    setEditingProposal(p);
    setErrorMsg(null);
    const snap = restoreRevision;
    setPropForm({
      proposalNumber: p.proposalNumber,
      proposalType: snap ? snap.proposalType : p.proposalType,
      title: snap ? snap.title : p.title,
      proposalDate: p.proposalDate,
      validUntil: p.validUntil,
      customerSource: p.customerSource,
      customerId: p.customerId || '',
      customerName: snap ? snap.customerName : p.customerName,
      customerAddress: p.customerAddress || '',
      customerEmail: p.customerEmail || '',
      customerPhone: p.customerPhone || '',
      contactPerson: snap ? snap.contactPerson : p.contactPerson,
      contactDesignation: snap ? snap.contactDesignation || '' : p.contactDesignation || '',
      customerLogoUrl: p.customerLogoUrl || '',
      existingProjectId: p.existingProjectId || '',
      sourceDraftId: p.sourceDraftId || '',
      sourceDraftName: p.sourceDraftName || '',
      scopeSummary: snap ? snap.scopeSummary : p.scopeSummary,
      deliverables: snap ? snap.deliverables : p.deliverables,
      deploymentTimeframe: snap ? snap.deploymentTimeframe : p.deploymentTimeframe,
      estimatedStartDate: p.estimatedStartDate || '',
      estimatedGoLiveDate: p.estimatedGoLiveDate || '',
      lineItems: (snap ? snap.lineItems : p.lineItems).map((li, i) => ({
        ...li,
        id: li.id || `li_${i}`,
      })),
      gstEnabled: snap ? snap.gstEnabled : p.gstEnabled,
      gstRate: snap ? snap.gstRate : p.gstRate,
      whtEnabled: snap ? snap.whtEnabled : p.whtEnabled,
      whtRate: snap ? snap.whtRate : p.whtRate,
      whtMode: (snap ? snap.whtMode : p.whtMode) === 'Add' ? 'Add' : 'Deduct',
      paymentTerms: snap ? snap.paymentTerms : p.paymentTerms,
      termsAndConditions: snap ? snap.termsAndConditions : p.termsAndConditions,
      showBankAccounts: Boolean(p.showBankAccounts),
      selectedBankIds: (p.paymentBankAccounts || []).map((b) => b.id),
      status: p.status === 'Converted' ? 'Approved' : p.status,
      changeNote: snap ? `Restored from v${snap.version}` : '',
      alsoSaveAsDraft: false,
      newDraftName: '',
      newDraftVersionLabel: 'v1.0 Latest',
    });
    setBuilderOpen(true);
  };

  const handleCustomerLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await compressLogoFileToDataUrl(file);
      setPropForm((prev) => ({ ...prev, customerLogoUrl: dataUrl }));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to process customer logo.');
    }
  };

  const handleSaveProposal = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!propForm.customerName.trim() || !propForm.contactPerson.trim() || !propForm.title.trim()) {
      setErrorMsg('Please fill Customer Name, Contact Person, and Proposal Title.');
      return;
    }
    const linkedCust =
      propForm.customerSource === 'existing'
        ? customers.find((c) => c.id === propForm.customerId)
        : undefined;
    if (linkedCust?.status === 'Blacklisted') {
      setErrorMsg(
        `Service Stopped: ${linkedCust.companyName} is Blacklisted.${
          linkedCust.blacklistReason ? ` Reason: ${linkedCust.blacklistReason}` : ''
        } Cannot create or update proposals while service is stopped.`
      );
      return;
    }
    setBusy(true);
    try {
      const selectedProj =
        propForm.proposalType === 'Application Extension' && propForm.existingProjectId
          ? projects.find((pr) => pr.id === propForm.existingProjectId)
          : undefined;

      const selectedBanks: InvoiceBankAccountInfo[] = propForm.showBankAccounts
        ? activeBankAccounts
            .filter((b) => propForm.selectedBankIds.includes(b.id))
            .slice(0, 2)
            .map((b) => ({
              id: b.id,
              bankName: b.bankName,
              accountTitle: b.accountTitle,
              accountNumber: b.accountNumber,
              ...(b.iban ? { iban: b.iban } : {}),
              ...(b.branchName ? { branchName: b.branchName } : {}),
            }))
        : [];

      const res = await saveProposal(uid, actorName, {
        id: editingProposal?.id,
        proposalNumber: propForm.proposalNumber,
        proposalType: propForm.proposalType,
        title: propForm.title,
        proposalDate: propForm.proposalDate,
        validUntil: propForm.validUntil,
        customerSource: propForm.customerSource,
        customerId: propForm.customerSource === 'existing' ? propForm.customerId : undefined,
        customerName: propForm.customerName,
        customerAddress: propForm.customerAddress,
        customerEmail: propForm.customerEmail,
        customerPhone: propForm.customerPhone,
        contactPerson: propForm.contactPerson,
        contactDesignation: propForm.contactDesignation,
        customerLogoUrl: propForm.customerLogoUrl,
        existingProjectId: selectedProj?.id,
        existingProjectName: selectedProj?.name,
        sourceDraftId: propForm.sourceDraftId || undefined,
        sourceDraftName: propForm.sourceDraftName || undefined,
        scopeSummary: propForm.scopeSummary,
        deliverables: propForm.deliverables,
        deploymentTimeframe: propForm.deploymentTimeframe,
        estimatedStartDate: propForm.estimatedStartDate,
        estimatedGoLiveDate: propForm.estimatedGoLiveDate,
        lineItems: propForm.lineItems,
        gstEnabled: propForm.gstEnabled,
        gstRate: propForm.gstRate,
        whtEnabled: propForm.whtEnabled,
        whtRate: propForm.whtRate,
        whtMode: propForm.whtMode,
        paymentTerms: propForm.paymentTerms,
        termsAndConditions: propForm.termsAndConditions,
        showBankAccounts: propForm.showBankAccounts,
        paymentBankAccounts: selectedBanks,
        status: propForm.status,
        changeNote: propForm.changeNote,
        existingProposal: editingProposal,
      });

      if (propForm.alsoSaveAsDraft && propForm.newDraftName.trim()) {
        const matchedSource = proposalDrafts.find((d) => d.id === propForm.sourceDraftId);
        await saveProposalDraft(uid, actorName, {
          draftName: propForm.newDraftName.trim(),
          proposalType: propForm.proposalType,
          versionLabel: propForm.newDraftVersionLabel.trim() || 'v1.0 Latest',
          titleTemplate: propForm.title,
          scopeSummary: propForm.scopeSummary,
          deliverables: propForm.deliverables,
          deploymentTimeframe: propForm.deploymentTimeframe,
          paymentTerms: propForm.paymentTerms,
          termsAndConditions: propForm.termsAndConditions,
          agreementLegalClauses:
            matchedSource?.agreementLegalClauses ||
            '1. SCOPE & ACCEPTANCE: Vendor shall deliver all milestones specified herein.\n2. CONFIDENTIALITY & IP: Governed by the laws of Pakistan.',
          defaultLineItems: liveCalc.lineItems,
          defaultGstEnabled: propForm.gstEnabled,
          defaultGstRate: propForm.gstRate,
          defaultWhtEnabled: propForm.whtEnabled,
          defaultWhtRate: propForm.whtRate,
          isDefault: false,
        });
      }

      setBuilderOpen(false);
      showNotice(
        `Saved Proposal ${res.proposalNumber} (v${res.version}) with full revision history.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save proposal.');
    } finally {
      setBusy(false);
    }
  };

  const openNewDraftModal = (existing?: ProposalDraftTemplate) => {
    setEditingDraft(existing || null);
    setErrorMsg(null);
    if (existing) {
      setDraftForm({
        draftName: existing.draftName,
        proposalType: existing.proposalType,
        versionLabel: existing.versionLabel,
        titleTemplate: existing.titleTemplate,
        scopeSummary: existing.scopeSummary,
        deliverables: existing.deliverables,
        deploymentTimeframe: existing.deploymentTimeframe,
        paymentTerms: existing.paymentTerms,
        termsAndConditions: existing.termsAndConditions,
        agreementLegalClauses: existing.agreementLegalClauses,
        defaultLineItems: existing.defaultLineItems.map((li, i) => ({
          ...li,
          id: li.id || `dli_${i}`,
        })),
        defaultGstEnabled: existing.defaultGstEnabled,
        defaultGstRate: existing.defaultGstRate,
        defaultWhtEnabled: existing.defaultWhtEnabled,
        defaultWhtRate: existing.defaultWhtRate,
        isDefault: existing.isDefault,
      });
    } else {
      setDraftForm({
        draftName: '',
        proposalType: 'Cloud Application',
        versionLabel: 'v1.0 Latest',
        titleTemplate: '',
        scopeSummary: '',
        deliverables: '',
        deploymentTimeframe: '6–8 Weeks',
        paymentTerms: '• 40% Advance upon approval\n• 30% UAT delivery\n• 30% Go-live',
        termsAndConditions: '1. Proposal validity is 30 calendar days.',
        agreementLegalClauses:
          '1. LICENSE & IP: Client receives corporate usage rights upon settlement of agreed fees.\n2. GOVERNING LAW: Applicable laws of Pakistan.',
        defaultLineItems: [
          { id: 'dli_1', title: 'Core Application Build', description: '', qty: 1, unitPrice: 600000, total: 600000 },
        ],
        defaultGstEnabled: false,
        defaultGstRate: 16,
        defaultWhtEnabled: false,
        defaultWhtRate: 4,
        isDefault: false,
      });
    }
    setDraftModalOpen(true);
  };

  const handleSaveDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    try {
      await saveProposalDraft(uid, actorName, {
        id: editingDraft?.id,
        ...draftForm,
      });
      setDraftModalOpen(false);
      showNotice(`Saved master draft "${draftForm.draftName}".`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save proposal draft.');
    } finally {
      setBusy(false);
    }
  };

  const openConvertAgreementModal = (p: Proposal) => {
    const linkedDraft = proposalDrafts.find((d) => d.id === p.sourceDraftId) ||
      proposalDrafts.find((d) => d.proposalType === p.proposalType);
    setConvertTarget(p);
    setConvertForm({
      agreementNumber: `AGR-${new Date().getFullYear()}-${String(agreements.length + 101).padStart(4, '0')}`,
      agreementDate: todayIso(),
      effectiveDate: p.estimatedStartDate || todayIso(),
      legalClauses:
        linkedDraft?.agreementLegalClauses ||
        '1. SCOPE OF SERVICES: Service Provider shall implement and deliver all modules listed in the approved commercial schedule within the agreed deployment timeframe.\n2. PAYMENT SCHEDULE: Client shall remit payments in PKR strictly against milestone completion and official invoices.\n3. CONFIDENTIALITY & IP: Both parties agree to keep proprietary credentials, financials, and business data strictly confidential.\n4. GOVERNING LAW: This Agreement shall be governed by the laws of Pakistan.',
      companySignerName: actorName || 'Authorized Director',
      companySignerTitle: 'Managing Director',
      clientSignerName: p.contactPerson,
      clientSignerDesignation: p.contactDesignation || '',
    });
  };

  const handleConvertAgreement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!convertTarget) return;
    const cust = convertTarget.customerId
      ? customers.find((c) => c.id === convertTarget.customerId)
      : undefined;
    if (cust?.status === 'Blacklisted') {
      setErrorMsg(
        `Service Stopped: ${cust.companyName} is Blacklisted.${
          cust.blacklistReason ? ` Reason: ${cust.blacklistReason}` : ''
        } Cannot convert proposal to an Agreement.`
      );
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await convertProposalToAgreement(uid, convertTarget, convertForm);
      setConvertTarget(null);
      setTab('agreements');
      showNotice(`Converted ${convertTarget.proposalNumber} into Agreement ${res.agreementNumber}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to convert proposal into agreement.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateProject = async (agr: Agreement) => {
    const cust = agr.customerId ? customers.find((c) => c.id === agr.customerId) : undefined;
    if (cust?.status === 'Blacklisted') {
      setErrorMsg(
        `Service Stopped: ${cust.companyName} is Blacklisted.${
          cust.blacklistReason ? ` Reason: ${cust.blacklistReason}` : ''
        } Cannot create project from agreement.`
      );
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      await createProjectFromAgreement(uid, agr, accounts, projects);
      showNotice(`Created Project from Agreement ${agr.agreementNumber} and linked to Projects & Allocation.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to create project from agreement.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateAdvanceInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!advInvAgreement) return;
    const cust = advInvAgreement.customerId
      ? customers.find((c) => c.id === advInvAgreement.customerId)
      : undefined;
    if (cust?.status === 'Blacklisted') {
      setErrorMsg(
        `Service Stopped: ${cust.companyName} is Blacklisted.${
          cust.blacklistReason ? ` Reason: ${cust.blacklistReason}` : ''
        } Cannot issue advance invoice.`
      );
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await createAdvanceInvoiceFromAgreement(uid, advInvAgreement, accounts, {
        advancePercentage: Number(advPct) || 50,
        dueDate: advDueDate,
      });
      setAdvInvAgreement(null);
      showNotice(`Created Draft Advance Invoice ${res.invoiceNumber} from ${advInvAgreement.agreementNumber}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to create advance invoice.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
    <div className={printTarget ? 'print:hidden space-y-6' : 'space-y-6'}>
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Proposals, Master Drafts &amp; Agreements
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Prepare Desktop, Cloud, and Extension proposals with dual-logo headers, optional GST/WHT, revision history, and Agreement conversion.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {permissions.create && (
            <>
              <button
                type="button"
                onClick={() => openNewDraftModal()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                <Layers className="w-4 h-4" />
                New Master Draft
              </button>
              <button
                type="button"
                onClick={() => openNewProposalModal()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap shrink-0"
              >
                <Plus className="w-4 h-4" />
                New Proposal
              </button>
            </>
          )}
        </div>
      </div>

      {toast && (
        <div className="p-3 text-sm bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 rounded-lg">
          {toast}
        </div>
      )}
      {errorMsg && (
        <div className="p-3 text-sm bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 rounded-lg">
          {errorMsg}
        </div>
      )}

      {/* KPI Summary Bar */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Saved Proposals</div>
          <div className="text-2xl font-semibold font-mono tabular-nums mt-1 text-slate-900 dark:text-slate-100">
            {kpiStats.totalProposals}
          </div>
          <div className="text-xs text-slate-400 mt-1">{proposalDrafts.length} latest master drafts</div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Active Pipeline Value</div>
          <div className="text-2xl font-semibold font-mono tabular-nums mt-1 text-slate-900 dark:text-slate-100">
            {formatCurrency(kpiStats.totalValue)}
          </div>
          <div className="text-xs text-slate-400 mt-1">Net including selected taxes</div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Ready for Agreement</div>
          <div className="text-2xl font-semibold font-mono tabular-nums mt-1 text-emerald-700 dark:text-emerald-400">
            {kpiStats.approvedReady}
          </div>
          <div className="text-xs text-slate-400 mt-1">Approved awaiting conversion</div>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">Signed / Pending Agreements</div>
          <div className="text-2xl font-semibold font-mono tabular-nums mt-1 text-indigo-700 dark:text-indigo-400">
            {kpiStats.activeAgreements}
          </div>
          <div className="text-xs text-slate-400 mt-1">{agreements.length} total agreements</div>
        </div>
      </div>

      {/* Tabs & Filters */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg">
          {[
            ...(permissions.view
              ? [
                  { id: 'proposals', label: `Proposals (${proposals.length})` },
                  { id: 'drafts', label: `Master Drafts (${proposalDrafts.length})` },
                ]
              : []),
            ...(agrPerms.view ? [{ id: 'agreements', label: `Agreements (${agreements.length})` }] : []),
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id as typeof tab)}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                tab === t.id
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as typeof typeFilter)}
            className="px-3 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900"
          >
            <option value="ALL">All Solution Tracks</option>
            {PROPOSAL_TYPES.map((pt) => (
              <option key={pt} value={pt}>
                {pt}
              </option>
            ))}
          </select>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search number, customer, title..."
              className="pl-8 pr-3 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900 w-56"
            />
          </div>
        </div>
      </div>

      {/* TAB 1: PROPOSALS LIST */}
      {tab === 'proposals' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                  <th className="py-3 px-5">Proposal &amp; Solution Track</th>
                  <th className="py-3 px-4">Customer &amp; Contact</th>
                  <th className="py-3 px-4">Timeframe &amp; Validity</th>
                  <th className="py-3 px-4 text-right">Net Total (PKR)</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {sortedProposals.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-3.5 px-5 align-top">
                      <div className="text-xs font-mono text-slate-500">
                        <span className="font-semibold text-slate-900 dark:text-slate-100">
                          {p.proposalNumber}
                        </span>
                        <span> · v{p.currentVersion}</span>
                        <span> · {p.proposalType}</span>
                      </div>
                      <div className="font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                        {p.title}
                      </div>
                      {p.existingProjectName && (
                        <div className="text-xs text-slate-500 mt-0.5">
                          Extending: {p.existingProjectName}
                        </div>
                      )}
                      {p.agreementNumber && (
                        <div className="text-xs font-mono text-emerald-700 dark:text-emerald-400 mt-0.5">
                          Agreement: {p.agreementNumber}
                        </div>
                      )}
                    </td>
                    <td className="py-3.5 px-4 align-top">
                      <div className="flex items-start gap-2.5">
                        {p.customerLogoUrl ? (
                          <img
                            src={p.customerLogoUrl}
                            alt={p.customerName}
                            referrerPolicy="no-referrer"
                            className="w-8 h-8 rounded border border-slate-200 dark:border-slate-700 object-contain bg-white shrink-0"
                          />
                        ) : (
                          <div className="w-8 h-8 rounded bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-xs font-bold text-slate-600 dark:text-slate-300 shrink-0">
                            {p.customerName.slice(0, 2).toUpperCase()}
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="font-medium text-slate-900 dark:text-slate-100">
                            {p.customerName}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400">
                            {p.contactPerson}
                            {p.contactDesignation ? ` · ${p.contactDesignation}` : ''}
                            <span> · {p.customerSource === 'manual' ? 'Manual Entry' : 'COA Customer'}</span>
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="py-3.5 px-4 align-top text-xs">
                      <div className="font-medium text-slate-800 dark:text-slate-200">
                        {p.deploymentTimeframe}
                      </div>
                      <div className="font-mono tabular-nums text-slate-500 mt-0.5">
                        Issued {p.proposalDate} · Valid {p.validUntil}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 align-top text-right font-mono tabular-nums">
                      <div className="font-semibold text-slate-900 dark:text-slate-100">
                        {formatCurrency(p.totalAmount)}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Sub {formatCurrency(p.subtotal)}
                        {p.gstEnabled ? ` · GST ${p.gstRate}%` : ''}
                        {p.whtEnabled ? ` · WHT ${p.whtRate}%` : ''}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 align-top">
                      <div className={`text-xs font-semibold ${statusTone(p.status)}`}>{p.status}</div>
                      {permissions.edit && p.status !== 'Converted' && (
                        <div className="flex flex-wrap gap-2 mt-1 text-[11px]">
                          {p.status === 'Draft' && (
                            <button
                              type="button"
                              onClick={() => updateProposalStatus(p.id, 'Sent')}
                              className="text-sky-600 dark:text-sky-400 hover:underline whitespace-nowrap"
                            >
                              Mark Sent
                            </button>
                          )}
                          {(p.status === 'Sent' || p.status === 'Revision Requested' || p.status === 'Draft') &&
                            permissions.approve && (
                              <button
                                type="button"
                                onClick={() => updateProposalStatus(p.id, 'Approved', actorName)}
                                className="text-emerald-600 dark:text-emerald-400 hover:underline whitespace-nowrap"
                              >
                                Approve
                              </button>
                            )}
                          {p.status === 'Sent' && (
                            <button
                              type="button"
                              onClick={() => updateProposalStatus(p.id, 'Revision Requested')}
                              className="text-amber-600 dark:text-amber-400 hover:underline whitespace-nowrap"
                            >
                              Revise
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="py-3.5 px-5 align-top text-right">
                      <div className="inline-flex flex-wrap justify-end items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setPrintTarget({ mode: 'proposal', proposal: p })}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          Print / PDF
                        </button>
                        <button
                          type="button"
                          onClick={() => setHistoryProposal(p)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap font-mono tabular-nums"
                        >
                          <History className="w-3.5 h-3.5" />
                          History ({p.revisions?.length || 1})
                        </button>
                        {permissions.edit && p.status !== 'Converted' && (
                          <button
                            type="button"
                            onClick={() => openEditProposalModal(p)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            Edit
                          </button>
                        )}
                        {agrPerms.create && p.status === 'Approved' && (
                          <button
                            type="button"
                            onClick={() => openConvertAgreementModal(p)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-md bg-emerald-700 text-white hover:bg-emerald-800 whitespace-nowrap"
                          >
                            <FileCheck2 className="w-3.5 h-3.5" />
                            Convert to Agreement
                          </button>
                        )}
                        {permissions.delete && p.status !== 'Converted' && (
                          <button
                            type="button"
                            onClick={() => deleteRecord('proposals', p.id)}
                            className="p-1.5 rounded-md text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                            title="Delete proposal"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
                {sortedProposals.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-12 px-6 text-center text-sm text-slate-500">
                      No proposals found. Click <strong>New Proposal</strong> or pick any template in{' '}
                      <strong>Master Drafts</strong> to create one.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 2: MASTER PROPOSAL DRAFTS (LATEST) */}
      {tab === 'drafts' && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {sortedDrafts.map((draft) => {
            const draftSub = draft.defaultLineItems.reduce((s, li) => s + (li.total || 0), 0);
            return (
              <div
                key={draft.id}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 flex flex-col justify-between space-y-4"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs font-mono text-slate-500">
                    <span className="font-semibold text-indigo-700 dark:text-indigo-400">
                      {draft.proposalType}
                    </span>
                    <span>{draft.versionLabel}</span>
                  </div>
                  <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                    {draft.draftName}
                  </h3>
                  <div className="text-xs text-slate-600 dark:text-slate-400 line-clamp-3">
                    {draft.scopeSummary}
                  </div>
                  <div className="pt-2 border-t border-slate-100 dark:border-slate-800 text-xs space-y-1">
                    <div className="flex justify-between">
                      <span className="text-slate-500">Timeframe</span>
                      <span className="font-medium text-slate-800 dark:text-slate-200">
                        {draft.deploymentTimeframe}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Baseline Estimate</span>
                      <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                        {formatCurrency(draftSub)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Tax Defaults</span>
                      <span className="font-mono text-slate-600 dark:text-slate-300">
                        GST {draft.defaultGstEnabled ? `${draft.defaultGstRate}%` : 'Opt'} · WHT{' '}
                        {draft.defaultWhtEnabled ? `${draft.defaultWhtRate}%` : 'Opt'}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                  {permissions.create && (
                    <button
                      type="button"
                      onClick={() => openNewProposalModal(draft)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap"
                    >
                      <FilePlus2 className="w-3.5 h-3.5" />
                      Use This Draft
                    </button>
                  )}
                  <div className="flex items-center gap-1">
                    {permissions.edit && (
                      <button
                        type="button"
                        onClick={() => openNewDraftModal(draft)}
                        className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                      >
                        Edit Draft
                      </button>
                    )}
                    {permissions.delete && !draft.isDefault && (
                      <button
                        type="button"
                        onClick={() => deleteProposalDraft(draft.id)}
                        className="p-1.5 rounded-md text-slate-400 hover:text-red-600"
                        title="Delete draft"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
          {sortedDrafts.length === 0 && (
            <div className="col-span-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-10 text-center text-sm text-slate-500">
              No proposal drafts match your filter.
            </div>
          )}
        </div>
      )}

      {/* TAB 3: APPROVED AGREEMENTS */}
      {tab === 'agreements' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                  <th className="py-3 px-5">Agreement &amp; Proposal Ref</th>
                  <th className="py-3 px-4">Client &amp; Signatories</th>
                  <th className="py-3 px-4">Effective &amp; Timeframe</th>
                  <th className="py-3 px-4 text-right">Contract Value (PKR)</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-5 text-right">Actions &amp; ERP Bridge</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {sortedAgreements.map((agr) => (
                  <tr key={agr.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-3.5 px-5 align-top">
                      <div className="text-xs font-mono text-slate-500">
                        <span className="font-semibold text-slate-900 dark:text-slate-100">
                          {agr.agreementNumber}
                        </span>
                        <span> · Ref {agr.proposalNumber} (v{agr.proposalVersion})</span>
                      </div>
                      <div className="font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                        {agr.title}
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">{agr.proposalType}</div>
                    </td>
                    <td className="py-3.5 px-4 align-top">
                      <div className="flex items-start gap-2.5">
                        {agr.customerLogoUrl ? (
                          <img
                            src={agr.customerLogoUrl}
                            alt={agr.customerName}
                            referrerPolicy="no-referrer"
                            className="w-8 h-8 rounded border border-slate-200 dark:border-slate-700 object-contain bg-white shrink-0"
                          />
                        ) : (
                          <div className="w-8 h-8 rounded bg-slate-100 dark:bg-slate-800 flex items-center justify-center text-xs font-bold text-slate-600 shrink-0">
                            {agr.customerName.slice(0, 2).toUpperCase()}
                          </div>
                        )}
                        <div className="text-xs">
                          <div className="font-medium text-sm text-slate-900 dark:text-slate-100">
                            {agr.customerName}
                          </div>
                          <div className="text-slate-500">
                            Client: {agr.clientSignerName}
                            {agr.clientSignerDesignation ? ` · ${agr.clientSignerDesignation}` : ''}
                          </div>
                          <div className="text-slate-500">
                            Vendor: {agr.companySignerName} · {agr.companySignerTitle}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="py-3.5 px-4 align-top text-xs">
                      <div className="font-medium text-slate-800 dark:text-slate-200">
                        {agr.deploymentTimeframe}
                      </div>
                      <div className="font-mono tabular-nums text-slate-500 mt-0.5">
                        Signed: {agr.agreementDate} · Effective: {agr.effectiveDate}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 align-top text-right font-mono tabular-nums">
                      <div className="font-semibold text-slate-900 dark:text-slate-100">
                        {formatCurrency(agr.totalAmount)}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Sub {formatCurrency(agr.subtotal)}
                        {agr.gstEnabled ? ` · GST ${agr.gstRate}%` : ''}
                        {agr.whtEnabled ? ` · WHT ${agr.whtRate}%` : ''}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 align-top">
                      <div className={`text-xs font-semibold ${statusTone(agr.status)}`}>
                        {agr.status}
                      </div>
                      {agrPerms.edit && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditAgreement(agr);
                            setAgrStatusForm({
                              status: agr.status,
                              companySignerName: agr.companySignerName,
                              companySignerTitle: agr.companySignerTitle,
                              clientSignerName: agr.clientSignerName,
                              clientSignerDesignation: agr.clientSignerDesignation || '',
                            });
                          }}
                          className="text-[11px] text-indigo-600 dark:text-indigo-400 hover:underline mt-1"
                        >
                          Update Status / Signers
                        </button>
                      )}
                    </td>
                    <td className="py-3.5 px-5 align-top text-right">
                      <div className="inline-flex flex-wrap justify-end items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setPrintTarget({ mode: 'agreement', agreement: agr })}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          Print Agreement
                        </button>
                        {!agr.linkedProjectId ? (
                          agrPerms.edit && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleCreateProject(agr)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 whitespace-nowrap"
                            >
                              <FolderPlus className="w-3.5 h-3.5" />
                              Create Project
                            </button>
                          )
                        ) : (
                          <button
                            type="button"
                            onClick={() => onNavigateModule('projects')}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md text-emerald-700 dark:text-emerald-400 border border-emerald-200 dark:border-emerald-800 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 whitespace-nowrap"
                          >
                            <ArrowRight className="w-3.5 h-3.5" />
                            Open Project
                          </button>
                        )}
                        {!agr.linkedInvoiceId ? (
                          agrPerms.edit && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                setAdvInvAgreement(agr);
                                setAdvPct('50');
                                setAdvDueDate(addDaysIso(todayIso(), 14));
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap"
                            >
                              <Receipt className="w-3.5 h-3.5" />
                              Create Advance Invoice
                            </button>
                          )
                        ) : (
                          <button
                            type="button"
                            onClick={() => onNavigateModule('invoicing')}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md text-sky-700 dark:text-sky-400 border border-sky-200 dark:border-sky-800 hover:bg-sky-50 dark:hover:bg-sky-950/40 whitespace-nowrap"
                          >
                            <ArrowRight className="w-3.5 h-3.5" />
                            Invoice {agr.linkedInvoiceId}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
                {sortedAgreements.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-12 px-6 text-center text-sm text-slate-500">
                      No agreements converted yet. Approve a proposal and click{' '}
                      <strong>Convert to Agreement</strong>.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* MODAL 1: PROPOSAL BUILDER (WITH DRAFT LOADER, EXISTING/MANUAL CUSTOMER, DUAL LOGO HEADER, GST/WHT) */}
      {builderOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-4xl max-h-[92vh] overflow-y-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <h2 className="text-lg font-semibold">
                  {editingProposal
                    ? `Edit Proposal ${editingProposal.proposalNumber} (Creates v${editingProposal.currentVersion + 1})`
                    : 'Create Customer Proposal'}
                </h2>
                <p className="text-xs text-slate-500">
                  Pick a latest updated master draft, select an existing customer or enter manual details, and configure GST/WHT.
                </p>
              </div>
              <button type="button" onClick={() => setBuilderOpen(false)} className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveProposal} className="space-y-5 text-sm">
              {/* Load from Master Draft Bar */}
              <div className="p-3.5 rounded-lg border border-indigo-200 dark:border-indigo-900 bg-indigo-50/50 dark:bg-indigo-950/30 flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs">
                  <div className="font-semibold text-indigo-900 dark:text-indigo-300 flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5" />
                    Select Latest Proposal Draft Template
                  </div>
                  <div className="text-slate-600 dark:text-slate-400 mt-0.5">
                    Auto-fills scope, deliverables, deployment timeframe, line items, and payment terms.
                  </div>
                </div>
                <select
                  value={propForm.sourceDraftId}
                  onChange={(e) => {
                    const chosen = proposalDrafts.find((d) => d.id === e.target.value);
                    if (chosen) applyDraftToProposalForm(chosen);
                  }}
                  className="px-3 py-1.5 text-xs border border-indigo-300 dark:border-indigo-800 rounded-lg bg-white dark:bg-slate-950 max-w-xs"
                >
                  <option value="">-- Choose Master Draft --</option>
                  {proposalDrafts.map((d) => (
                    <option key={d.id} value={d.id}>
                      [{d.proposalType}] {d.draftName} ({d.versionLabel})
                    </option>
                  ))}
                </select>
              </div>

              {/* Dual-Logo Live Header Preview */}
              <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-4 bg-slate-50/60 dark:bg-slate-950/40">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-3">
                  Live Header Preview (Company Logo + Client Details &amp; Logo)
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
                  <div className="flex items-center gap-3">
                    <PowersoftLogo branding={branding} compact />
                  </div>
                  <div className="sm:text-right flex items-center sm:justify-end gap-3">
                    {propForm.customerLogoUrl ? (
                      <img
                        src={propForm.customerLogoUrl}
                        alt="Client Logo"
                        referrerPolicy="no-referrer"
                        className="h-11 max-w-[110px] object-contain border border-slate-200 dark:border-slate-700 rounded p-1 bg-white"
                      />
                    ) : (
                      <div className="h-10 w-10 rounded bg-slate-200 dark:bg-slate-800 flex items-center justify-center text-xs font-bold text-slate-600">
                        {(propForm.customerName || 'CL').slice(0, 2).toUpperCase()}
                      </div>
                    )}
                    <div className="text-xs min-w-0">
                      <div className="font-bold text-slate-900 dark:text-slate-100 truncate">
                        {propForm.customerName || 'Client Organization Name'}
                      </div>
                      <div className="text-slate-600 dark:text-slate-300 truncate">
                        {propForm.contactPerson || 'Contact Person'}
                        {propForm.contactDesignation ? ` · ${propForm.contactDesignation}` : ''}
                      </div>
                      <div className="text-slate-400 truncate">
                        {propForm.customerAddress || 'Client Street / City Address'}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Customer Source Toggle + Fields */}
              <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                    <Building2 className="w-3.5 h-3.5" />
                    Customer Details (Existing Customer or Manual Entry)
                  </div>
                  <div className="inline-flex p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        setPropForm((prev) => ({ ...prev, customerSource: 'existing' }));
                        if (propForm.customerId) applyExistingCustomerToForm(propForm.customerId);
                      }}
                      className={`px-3 py-1 rounded-md font-medium whitespace-nowrap ${
                        propForm.customerSource === 'existing'
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-500'
                      }`}
                    >
                      Existing Customer
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setPropForm((prev) => ({
                          ...prev,
                          customerSource: 'manual',
                          customerId: '',
                        }))
                      }
                      className={`px-3 py-1 rounded-md font-medium whitespace-nowrap ${
                        propForm.customerSource === 'manual'
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-500'
                      }`}
                    >
                      Manual Customer Entry
                    </button>
                  </div>
                </div>

                {propForm.customerSource === 'existing' && (
                  <div className="space-y-2">
                    <label className="block text-xs text-slate-500 mb-1">Select Saved Customer *</label>
                    <select
                      value={propForm.customerId}
                      onChange={(e) => applyExistingCustomerToForm(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                    >
                      <option value="">-- Select Customer --</option>
                      {customers.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.code} · {c.companyName} ({c.contactPerson})
                          {c.status === 'Blacklisted' ? ' — [BLACKLISTED · SERVICE STOPPED]' : ''}
                        </option>
                      ))}
                    </select>
                    {(() => {
                      const selCust = customers.find((c) => c.id === propForm.customerId);
                      if (selCust?.status !== 'Blacklisted') return null;
                      return (
                        <div className="p-2.5 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-xs text-red-800 dark:text-red-200 flex items-start gap-2">
                          <Ban className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                          <div>
                            <span className="font-semibold">Service Stopped — Blacklisted Customer:</span>{' '}
                            {selCust.blacklistReason || 'Service stopped by administrator.'}
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">Customer / Company Name *</label>
                    <input
                      required
                      value={propForm.customerName}
                      onChange={(e) => setPropForm({ ...propForm, customerName: e.target.value })}
                      placeholder="Crescent Logistics (Pvt) Ltd"
                      className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">Contact Person *</label>
                    <input
                      required
                      value={propForm.contactPerson}
                      onChange={(e) => setPropForm({ ...propForm, contactPerson: e.target.value })}
                      placeholder="Bilal Siddiqui"
                      className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">Contact Designation</label>
                    <input
                      value={propForm.contactDesignation}
                      onChange={(e) => setPropForm({ ...propForm, contactDesignation: e.target.value })}
                      placeholder="Chief Executive Officer / IT Director"
                      className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs text-slate-500 mb-1">Customer Address</label>
                    <input
                      value={propForm.customerAddress}
                      onChange={(e) => setPropForm({ ...propForm, customerAddress: e.target.value })}
                      placeholder="Plot 14, Gulberg III, Lahore"
                      className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">Phone / Email</label>
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        value={propForm.customerPhone}
                        onChange={(e) => setPropForm({ ...propForm, customerPhone: e.target.value })}
                        placeholder="+92-300-..."
                        className="w-full px-2.5 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 text-xs font-mono"
                      />
                      <input
                        type="email"
                        value={propForm.customerEmail}
                        onChange={(e) => setPropForm({ ...propForm, customerEmail: e.target.value })}
                        placeholder="email@client.pk"
                        className="w-full px-2.5 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 text-xs"
                      />
                    </div>
                  </div>
                </div>

                {/* Customer Logo Upload */}
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
                    <ImagePlus className="w-3.5 h-3.5" />
                    {propForm.customerLogoUrl ? 'Change Customer Logo' : 'Upload Customer Logo'}
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/svg+xml"
                      onChange={handleCustomerLogoUpload}
                      className="hidden"
                    />
                  </label>
                  {propForm.customerLogoUrl && (
                    <button
                      type="button"
                      onClick={() => setPropForm({ ...propForm, customerLogoUrl: '' })}
                      className="text-xs text-red-600 hover:underline"
                    >
                      Remove Logo
                    </button>
                  )}
                  <span className="text-[11px] text-slate-400">
                    Shown alongside your company logo in Proposal &amp; Agreement header.
                  </span>
                </div>
              </div>

              {/* Track, Title, Dates, Timeframe */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Proposal Number *</label>
                  <input
                    required
                    value={propForm.proposalNumber}
                    onChange={(e) => setPropForm({ ...propForm, proposalNumber: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Proposal Type *</label>
                  <select
                    value={propForm.proposalType}
                    onChange={(e) =>
                      setPropForm({ ...propForm, proposalType: e.target.value as ProposalType })
                    }
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  >
                    {PROPOSAL_TYPES.map((pt) => (
                      <option key={pt} value={pt}>
                        {pt}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Proposal Date *</label>
                  <input
                    type="date"
                    required
                    value={propForm.proposalDate}
                    onChange={(e) => setPropForm({ ...propForm, proposalDate: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Valid Until *</label>
                  <input
                    type="date"
                    required
                    value={propForm.validUntil}
                    onChange={(e) => setPropForm({ ...propForm, validUntil: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs text-slate-500 mb-1">Proposal Title *</label>
                  <input
                    required
                    value={propForm.title}
                    onChange={(e) => setPropForm({ ...propForm, title: e.target.value })}
                    placeholder="Enterprise Cloud ERP Implementation"
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Deployment Timeframe *</label>
                  <input
                    required
                    value={propForm.deploymentTimeframe}
                    onChange={(e) => setPropForm({ ...propForm, deploymentTimeframe: e.target.value })}
                    placeholder="6–8 Weeks"
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Proposal Status</label>
                  <select
                    value={propForm.status}
                    onChange={(e) =>
                      setPropForm({ ...propForm, status: e.target.value as ProposalStatus })
                    }
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  >
                    <option value="Draft">Draft</option>
                    <option value="Sent">Sent</option>
                    <option value="Revision Requested">Revision Requested</option>
                    <option value="Approved">Approved</option>
                    <option value="Rejected">Rejected</option>
                  </select>
                </div>

                {propForm.proposalType === 'Application Extension' && (
                  <div className="sm:col-span-2">
                    <label className="block text-xs text-slate-500 mb-1">
                      Existing Application / Project Being Extended
                    </label>
                    <select
                      value={propForm.existingProjectId}
                      onChange={(e) =>
                        setPropForm({ ...propForm, existingProjectId: e.target.value })
                      }
                      className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                    >
                      <option value="">-- Optional: Select Existing Project --</option>
                      {projects.map((pr) => (
                        <option key={pr.id} value={pr.id}>
                          {pr.code} · {pr.name} ({pr.customerName})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label className="block text-xs text-slate-500 mb-1">Est. Start Date</label>
                  <input
                    type="date"
                    value={propForm.estimatedStartDate}
                    onChange={(e) => setPropForm({ ...propForm, estimatedStartDate: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Est. Go-Live Date</label>
                  <input
                    type="date"
                    value={propForm.estimatedGoLiveDate}
                    onChange={(e) => setPropForm({ ...propForm, estimatedGoLiveDate: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono"
                  />
                </div>
              </div>

              {/* Scope & Deliverables */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Executive Scope Summary</label>
                  <textarea
                    rows={4}
                    value={propForm.scopeSummary}
                    onChange={(e) => setPropForm({ ...propForm, scopeSummary: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Key Deliverables</label>
                  <textarea
                    rows={4}
                    value={propForm.deliverables}
                    onChange={(e) => setPropForm({ ...propForm, deliverables: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 text-xs"
                  />
                </div>
              </div>

              {/* Line Items & Taxes (Optional GST / Optional WHT) */}
              <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Scope &amp; Pricing Schedule (PKR)
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setPropForm((prev) => ({
                        ...prev,
                        lineItems: [
                          ...prev.lineItems,
                          {
                            id: `li_${Date.now()}`,
                            title: '',
                            description: '',
                            qty: 1,
                            unitPrice: 0,
                            total: 0,
                          },
                        ],
                      }))
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Line
                  </button>
                </div>

                <div className="space-y-2">
                  {propForm.lineItems.map((li, idx) => (
                    <div key={li.id || idx} className="grid grid-cols-12 gap-2 items-start text-xs">
                      <div className="col-span-5 space-y-1">
                        <input
                          required
                          placeholder="Module / Deliverable title"
                          value={li.title}
                          onChange={(e) => {
                            const next = [...propForm.lineItems];
                            next[idx] = { ...li, title: e.target.value };
                            setPropForm({ ...propForm, lineItems: next });
                          }}
                          className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
                        />
                        <input
                          placeholder="Optional brief specification"
                          value={li.description || ''}
                          onChange={(e) => {
                            const next = [...propForm.lineItems];
                            next[idx] = { ...li, description: e.target.value };
                            setPropForm({ ...propForm, lineItems: next });
                          }}
                          className="w-full px-2.5 py-1 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 text-[11px]"
                        />
                      </div>
                      <div className="col-span-2">
                        <input
                          type="number"
                          min="0.01"
                          step="any"
                          value={li.qty}
                          onChange={(e) => {
                            const qty = Number(e.target.value) || 0;
                            const next = [...propForm.lineItems];
                            next[idx] = { ...li, qty, total: qty * li.unitPrice };
                            setPropForm({ ...propForm, lineItems: next });
                          }}
                          className="w-full px-2 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 font-mono text-right"
                        />
                      </div>
                      <div className="col-span-2">
                        <input
                          type="number"
                          min="0"
                          step="1"
                          value={li.unitPrice}
                          onChange={(e) => {
                            const unitPrice = Number(e.target.value) || 0;
                            const next = [...propForm.lineItems];
                            next[idx] = { ...li, unitPrice, total: li.qty * unitPrice };
                            setPropForm({ ...propForm, lineItems: next });
                          }}
                          className="w-full px-2 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 font-mono text-right"
                        />
                      </div>
                      <div className="col-span-2 py-1.5 text-right font-mono tabular-nums font-semibold">
                        {formatCurrency(li.qty * li.unitPrice)}
                      </div>
                      <div className="col-span-1 text-right">
                        {propForm.lineItems.length > 1 && (
                          <button
                            type="button"
                            onClick={() =>
                              setPropForm({
                                ...propForm,
                                lineItems: propForm.lineItems.filter((_, i) => i !== idx),
                              })
                            }
                            className="p-1.5 text-slate-400 hover:text-red-600"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                {/* Optional GST / Optional WHT Controls + Summary */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-3 border-t border-slate-200 dark:border-slate-800">
                  <div className="space-y-2.5 text-xs">
                    <div className="flex flex-wrap items-center gap-3">
                      <label className="inline-flex items-center gap-2 font-medium">
                        <input
                          type="checkbox"
                          checked={propForm.gstEnabled}
                          onChange={(e) =>
                            setPropForm({ ...propForm, gstEnabled: e.target.checked })
                          }
                        />
                        Apply Optional GST %
                      </label>
                      {propForm.gstEnabled && (
                        <input
                          type="number"
                          min="0"
                          max="100"
                          step="0.5"
                          value={propForm.gstRate}
                          onChange={(e) =>
                            setPropForm({ ...propForm, gstRate: Number(e.target.value) || 0 })
                          }
                          className="w-20 px-2 py-1 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 font-mono text-right"
                        />
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-3">
                      <label className="inline-flex items-center gap-2 font-medium">
                        <input
                          type="checkbox"
                          checked={propForm.whtEnabled}
                          onChange={(e) =>
                            setPropForm({ ...propForm, whtEnabled: e.target.checked })
                          }
                        />
                        Apply Optional WHT %
                      </label>
                      {propForm.whtEnabled && (
                        <>
                          <input
                            type="number"
                            min="0"
                            max="100"
                            step="0.5"
                            value={propForm.whtRate}
                            onChange={(e) =>
                              setPropForm({ ...propForm, whtRate: Number(e.target.value) || 0 })
                            }
                            className="w-20 px-2 py-1 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 font-mono text-right"
                          />
                          <select
                            value={propForm.whtMode}
                            onChange={(e) =>
                              setPropForm({
                                ...propForm,
                                whtMode: e.target.value as 'Add' | 'Deduct',
                              })
                            }
                            className="px-2 py-1 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
                          >
                            <option value="Deduct">Deduct (Withheld by Client)</option>
                            <option value="Add">Add (Gross-Up Tax)</option>
                          </select>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 rounded-lg p-3 space-y-1 text-xs font-mono tabular-nums">
                    <div className="flex justify-between">
                      <span className="text-slate-500">Subtotal</span>
                      <span>{formatCurrency(liveCalc.subtotal)}</span>
                    </div>
                    {propForm.gstEnabled && (
                      <div className="flex justify-between text-slate-700 dark:text-slate-300">
                        <span>+ GST ({liveCalc.gstRate}%)</span>
                        <span>+ {formatCurrency(liveCalc.gstAmount)}</span>
                      </div>
                    )}
                    {propForm.whtEnabled && (
                      <div className="flex justify-between text-slate-700 dark:text-slate-300">
                        <span>
                          {liveCalc.whtMode === 'Add' ? '+' : '-'} WHT ({liveCalc.whtRate}%)
                        </span>
                        <span>
                          {liveCalc.whtMode === 'Add' ? '+' : '-'} {formatCurrency(liveCalc.whtAmount)}
                        </span>
                      </div>
                    )}
                    <div className="flex justify-between pt-1.5 border-t border-slate-200 dark:border-slate-800 text-sm font-bold text-slate-900 dark:text-slate-100">
                      <span>Net Proposal Value</span>
                      <span>{formatCurrency(liveCalc.totalAmount)}</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Payment Terms, Terms & Conditions, Bank Accounts */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Payment Terms Schedule</label>
                  <textarea
                    rows={3}
                    value={propForm.paymentTerms}
                    onChange={(e) => setPropForm({ ...propForm, paymentTerms: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Terms &amp; Conditions</label>
                  <textarea
                    rows={3}
                    value={propForm.termsAndConditions}
                    onChange={(e) =>
                      setPropForm({ ...propForm, termsAndConditions: e.target.value })
                    }
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 text-xs"
                  />
                </div>
              </div>

              {activeBankAccounts.length > 0 && (
                <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-3.5 space-y-2 text-xs">
                  <label className="inline-flex items-center gap-2 font-semibold text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={propForm.showBankAccounts}
                      onChange={(e) =>
                        setPropForm({ ...propForm, showBankAccounts: e.target.checked })
                      }
                    />
                    <Landmark className="w-3.5 h-3.5" />
                    Include Remittance Bank Accounts (Select up to 2)
                  </label>
                  {propForm.showBankAccounts && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                      {activeBankAccounts.map((ba) => {
                        const checked = propForm.selectedBankIds.includes(ba.id);
                        return (
                          <label
                            key={ba.id}
                            className="flex items-start gap-2 p-2 rounded border border-slate-200 dark:border-slate-700 cursor-pointer"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={!checked && propForm.selectedBankIds.length >= 2}
                              onChange={(e) => {
                                const next = e.target.checked
                                  ? [...propForm.selectedBankIds, ba.id].slice(0, 2)
                                  : propForm.selectedBankIds.filter((id) => id !== ba.id);
                                setPropForm({ ...propForm, selectedBankIds: next });
                              }}
                            />
                            <div>
                              <div className="font-semibold">{ba.bankName}</div>
                              <div className="font-mono text-[11px] text-slate-500">
                                {ba.accountNumber} · {ba.accountTitle}
                              </div>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* Revision Note & Optional Save Back as Draft */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div>
                  <label className="block text-slate-500 mb-1">
                    {editingProposal ? `Revision Note (for v${editingProposal.currentVersion + 1})` : 'Initial Revision Note'}
                  </label>
                  <input
                    value={propForm.changeNote}
                    onChange={(e) => setPropForm({ ...propForm, changeNote: e.target.value })}
                    placeholder={
                      editingProposal
                        ? 'e.g., Adjusted milestone split & deployment timeframe'
                        : 'Initial proposal baseline'
                    }
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  />
                </div>
                <div className="space-y-2 border border-slate-200 dark:border-slate-800 rounded-lg p-3">
                  <label className="inline-flex items-center gap-2 font-medium">
                    <input
                      type="checkbox"
                      checked={propForm.alsoSaveAsDraft}
                      onChange={(e) =>
                        setPropForm({ ...propForm, alsoSaveAsDraft: e.target.checked })
                      }
                    />
                    Also save wording/pricing as a new Master Draft
                  </label>
                  {propForm.alsoSaveAsDraft && (
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        required
                        value={propForm.newDraftName}
                        onChange={(e) => setPropForm({ ...propForm, newDraftName: e.target.value })}
                        placeholder="Master Draft Name"
                        className="px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
                      />
                      <input
                        value={propForm.newDraftVersionLabel}
                        onChange={(e) =>
                          setPropForm({ ...propForm, newDraftVersionLabel: e.target.value })
                        }
                        placeholder="v2.5 Latest"
                        className="px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
                      />
                    </div>
                  )}
                </div>
              </div>

              <div className="flex justify-end gap-3 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setBuilderOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={
                    busy ||
                    (propForm.customerSource === 'existing' &&
                      customers.find((c) => c.id === propForm.customerId)?.status === 'Blacklisted')
                  }
                  className="px-5 py-2 rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 font-medium disabled:opacity-50"
                >
                  {busy
                    ? 'Saving...'
                    : editingProposal
                    ? `Save Revision v${editingProposal.currentVersion + 1}`
                    : 'Save Proposal'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2: MASTER PROPOSAL DRAFT EDITOR */}
      {draftModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-3xl max-h-[90vh] overflow-y-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h2 className="text-lg font-semibold">
                {editingDraft ? `Update Master Draft · ${editingDraft.draftName}` : 'New Master Proposal Draft'}
              </h2>
              <button type="button" onClick={() => setDraftModalOpen(false)} className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveDraft} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-slate-500 mb-1">Draft Template Name *</label>
                  <input
                    required
                    value={draftForm.draftName}
                    onChange={(e) => setDraftForm({ ...draftForm, draftName: e.target.value })}
                    placeholder="Cloud SaaS Multi-Branch ERP (Latest 2026)"
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-slate-500 mb-1">Version Label *</label>
                  <input
                    required
                    value={draftForm.versionLabel}
                    onChange={(e) => setDraftForm({ ...draftForm, versionLabel: e.target.value })}
                    placeholder="v3.2 Latest"
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-slate-500 mb-1">Solution Track *</label>
                  <select
                    value={draftForm.proposalType}
                    onChange={(e) =>
                      setDraftForm({ ...draftForm, proposalType: e.target.value as ProposalType })
                    }
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  >
                    {PROPOSAL_TYPES.map((pt) => (
                      <option key={pt} value={pt}>
                        {pt}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-slate-500 mb-1">Default Proposal Title *</label>
                  <input
                    required
                    value={draftForm.titleTemplate}
                    onChange={(e) => setDraftForm({ ...draftForm, titleTemplate: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-500 mb-1">Default Deployment Timeframe *</label>
                  <input
                    required
                    value={draftForm.deploymentTimeframe}
                    onChange={(e) =>
                      setDraftForm({ ...draftForm, deploymentTimeframe: e.target.value })
                    }
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-4 pt-5">
                  <label className="inline-flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={draftForm.defaultGstEnabled}
                      onChange={(e) =>
                        setDraftForm({ ...draftForm, defaultGstEnabled: e.target.checked })
                      }
                    />
                    Default GST ({draftForm.defaultGstRate}%)
                  </label>
                  <label className="inline-flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={draftForm.defaultWhtEnabled}
                      onChange={(e) =>
                        setDraftForm({ ...draftForm, defaultWhtEnabled: e.target.checked })
                      }
                    />
                    Default WHT ({draftForm.defaultWhtRate}%)
                  </label>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-500 mb-1">Scope Summary</label>
                  <textarea
                    rows={3}
                    value={draftForm.scopeSummary}
                    onChange={(e) => setDraftForm({ ...draftForm, scopeSummary: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-slate-500 mb-1">Key Deliverables</label>
                  <textarea
                    rows={3}
                    value={draftForm.deliverables}
                    onChange={(e) => setDraftForm({ ...draftForm, deliverables: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-slate-500 mb-1">Payment Terms</label>
                  <textarea
                    rows={3}
                    value={draftForm.paymentTerms}
                    onChange={(e) => setDraftForm({ ...draftForm, paymentTerms: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-slate-500 mb-1">Terms &amp; Conditions</label>
                  <textarea
                    rows={3}
                    value={draftForm.termsAndConditions}
                    onChange={(e) =>
                      setDraftForm({ ...draftForm, termsAndConditions: e.target.value })
                    }
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  />
                </div>
              </div>

              <div>
                <label className="block text-slate-500 mb-1">Default Agreement Legal Clauses</label>
                <textarea
                  rows={3}
                  value={draftForm.agreementLegalClauses}
                  onChange={(e) =>
                    setDraftForm({ ...draftForm, agreementLegalClauses: e.target.value })
                  }
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                />
              </div>

              <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-3 space-y-2">
                <div className="flex justify-between items-center font-semibold">
                  <span>Default Pricing Line Items</span>
                  <button
                    type="button"
                    onClick={() =>
                      setDraftForm({
                        ...draftForm,
                        defaultLineItems: [
                          ...draftForm.defaultLineItems,
                          { id: `dli_${Date.now()}`, title: '', qty: 1, unitPrice: 100000, total: 100000 },
                        ],
                      })
                    }
                    className="px-2 py-1 border border-slate-200 dark:border-slate-700 rounded"
                  >
                    + Add Line
                  </button>
                </div>
                {draftForm.defaultLineItems.map((li, i) => (
                  <div key={li.id || i} className="grid grid-cols-12 gap-2 items-center">
                    <input
                      required
                      placeholder="Deliverable title"
                      value={li.title}
                      onChange={(e) => {
                        const next = [...draftForm.defaultLineItems];
                        next[i] = { ...li, title: e.target.value };
                        setDraftForm({ ...draftForm, defaultLineItems: next });
                      }}
                      className="col-span-6 px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
                    />
                    <input
                      type="number"
                      min="1"
                      value={li.qty}
                      onChange={(e) => {
                        const qty = Number(e.target.value) || 1;
                        const next = [...draftForm.defaultLineItems];
                        next[i] = { ...li, qty, total: qty * li.unitPrice };
                        setDraftForm({ ...draftForm, defaultLineItems: next });
                      }}
                      className="col-span-2 px-2 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 font-mono text-right"
                    />
                    <input
                      type="number"
                      min="0"
                      value={li.unitPrice}
                      onChange={(e) => {
                        const unitPrice = Number(e.target.value) || 0;
                        const next = [...draftForm.defaultLineItems];
                        next[i] = { ...li, unitPrice, total: li.qty * unitPrice };
                        setDraftForm({ ...draftForm, defaultLineItems: next });
                      }}
                      className="col-span-3 px-2 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950 font-mono text-right"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (draftForm.defaultLineItems.length <= 1) return;
                        setDraftForm({
                          ...draftForm,
                          defaultLineItems: draftForm.defaultLineItems.filter((_, idx) => idx !== i),
                        });
                      }}
                      className="col-span-1 text-slate-400 hover:text-red-600 text-center"
                    >
                      <Trash2 className="w-3.5 h-3.5 inline" />
                    </button>
                  </div>
                ))}
              </div>

              <div className="flex justify-end gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setDraftModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-5 py-2 rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 font-medium"
                >
                  {busy ? 'Saving...' : 'Save Master Draft'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 3: PROPOSAL REVISION HISTORY */}
      {historyProposal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-3xl max-h-[88vh] overflow-y-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <h2 className="text-lg font-semibold">
                  Revision History · {historyProposal.proposalNumber}
                </h2>
                <p className="text-xs text-slate-500">
                  {historyProposal.customerName} · {historyProposal.revisions?.length || 1} saved revision(s)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setHistoryProposal(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="divide-y divide-slate-200 dark:divide-slate-800">
              {[...(historyProposal.revisions || [])]
                .sort((a, b) => b.version - a.version)
                .map((rev) => (
                  <div key={rev.version} className="py-4 space-y-2">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2 text-xs font-mono">
                          <span className="font-bold text-slate-900 dark:text-slate-100">
                            Revision v{rev.version}
                          </span>
                          <span className="text-slate-400">·</span>
                          <span className="text-slate-500">
                            {rev.savedAtIso.slice(0, 16).replace('T', ' ')}
                          </span>
                          <span className="text-slate-400">·</span>
                          <span className="text-slate-600 dark:text-slate-300">
                            {rev.savedByName}
                          </span>
                        </div>
                        <div className="text-sm font-medium text-slate-900 dark:text-slate-100 mt-1">
                          {rev.title}
                        </div>
                        {rev.changeNote && (
                          <div className="text-xs text-slate-500 mt-0.5">{rev.changeNote}</div>
                        )}
                      </div>

                      <div className="text-right font-mono tabular-nums text-xs">
                        <div className="text-sm font-bold text-slate-900 dark:text-slate-100">
                          {formatCurrency(rev.totalAmount)}
                        </div>
                        <div className="text-slate-500">
                          {rev.deploymentTimeframe} · {rev.lineItems.length} item(s)
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() =>
                          setPrintTarget({
                            mode: 'proposal',
                            proposal: historyProposal,
                            revisionSnapshot: rev,
                          })
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        Print / PDF v{rev.version}
                      </button>
                      {permissions.edit && historyProposal.status !== 'Converted' && (
                        <button
                          type="button"
                          onClick={() => {
                            const target = historyProposal;
                            setHistoryProposal(null);
                            openEditProposalModal(target, rev);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded border border-indigo-200 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/40"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          Restore into Editor
                        </button>
                      )}
                    </div>
                  </div>
                ))}
            </div>
          </div>
        </div>
      )}

      {/* MODAL 4: CONVERT APPROVED PROPOSAL -> AGREEMENT */}
      {convertTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <h2 className="text-lg font-semibold">
                  Convert {convertTarget.proposalNumber} to Agreement Document
                </h2>
                <p className="text-xs text-slate-500">
                  {convertTarget.customerName} · Net Contract Value {formatCurrency(convertTarget.totalAmount)}
                </p>
              </div>
              <button type="button" onClick={() => setConvertTarget(null)} className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleConvertAgreement} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-slate-500 mb-1">Agreement Number *</label>
                  <input
                    required
                    value={convertForm.agreementNumber}
                    onChange={(e) =>
                      setConvertForm({ ...convertForm, agreementNumber: e.target.value })
                    }
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-slate-500 mb-1">Agreement Date *</label>
                  <input
                    type="date"
                    required
                    value={convertForm.agreementDate}
                    onChange={(e) =>
                      setConvertForm({ ...convertForm, agreementDate: e.target.value })
                    }
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-slate-500 mb-1">Effective Date *</label>
                  <input
                    type="date"
                    required
                    value={convertForm.effectiveDate}
                    onChange={(e) =>
                      setConvertForm({ ...convertForm, effectiveDate: e.target.value })
                    }
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-500 mb-1">Company Signatory Name *</label>
                  <input
                    required
                    value={convertForm.companySignerName}
                    onChange={(e) =>
                      setConvertForm({ ...convertForm, companySignerName: e.target.value })
                    }
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-slate-500 mb-1">Company Signatory Title *</label>
                  <input
                    required
                    value={convertForm.companySignerTitle}
                    onChange={(e) =>
                      setConvertForm({ ...convertForm, companySignerTitle: e.target.value })
                    }
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-slate-500 mb-1">Client Signatory Name *</label>
                  <input
                    required
                    value={convertForm.clientSignerName}
                    onChange={(e) =>
                      setConvertForm({ ...convertForm, clientSignerName: e.target.value })
                    }
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-slate-500 mb-1">Client Signatory Designation</label>
                  <input
                    value={convertForm.clientSignerDesignation}
                    onChange={(e) =>
                      setConvertForm({ ...convertForm, clientSignerDesignation: e.target.value })
                    }
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  />
                </div>
              </div>

              <div>
                <label className="block text-slate-500 mb-1">Agreement Legal Clauses &amp; Covenants</label>
                <textarea
                  rows={5}
                  required
                  value={convertForm.legalClauses}
                  onChange={(e) => setConvertForm({ ...convertForm, legalClauses: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                />
              </div>

              {convertTarget.customerId &&
                customers.find((c) => c.id === convertTarget.customerId)?.status === 'Blacklisted' && (
                  <div className="p-3 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-xs text-red-800 dark:text-red-200 flex items-start gap-2">
                    <Ban className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                    <div>
                      <div className="font-semibold">Service Stopped — Customer Blacklisted</div>
                      <div>
                        Reason:{' '}
                        {customers.find((c) => c.id === convertTarget.customerId)?.blacklistReason ||
                          'Service suspended by administrator.'}
                      </div>
                    </div>
                  </div>
                )}

              <div className="flex justify-end gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setConvertTarget(null)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={
                    busy ||
                    Boolean(
                      convertTarget.customerId &&
                        customers.find((c) => c.id === convertTarget.customerId)?.status ===
                          'Blacklisted'
                    )
                  }
                  className="px-5 py-2 rounded-lg bg-emerald-700 text-white hover:bg-emerald-800 disabled:opacity-50 font-semibold"
                >
                  {busy ? 'Converting...' : 'Create Formal Agreement'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 5: UPDATE AGREEMENT STATUS & SIGNERS */}
      {editAgreement && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h2 className="text-base font-semibold">
                Update Agreement · {editAgreement.agreementNumber}
              </h2>
              <button type="button" onClick={() => setEditAgreement(null)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setBusy(true);
                try {
                  await updateAgreementStatus(editAgreement.id, agrStatusForm.status, {
                    companySignerName: agrStatusForm.companySignerName,
                    companySignerTitle: agrStatusForm.companySignerTitle,
                    clientSignerName: agrStatusForm.clientSignerName,
                    clientSignerDesignation: agrStatusForm.clientSignerDesignation,
                  });
                  setEditAgreement(null);
                  showNotice(`Updated Agreement ${editAgreement.agreementNumber} (${agrStatusForm.status}).`);
                } finally {
                  setBusy(false);
                }
              }}
              className="space-y-3 text-xs"
            >
              <div>
                <label className="block text-slate-500 mb-1">Agreement Status</label>
                <select
                  value={agrStatusForm.status}
                  onChange={(e) =>
                    setAgrStatusForm({ ...agrStatusForm, status: e.target.value as AgreementStatus })
                  }
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                >
                  <option value="Pending Signature">Pending Signature</option>
                  <option value="Active Signed">Active Signed</option>
                  <option value="Completed">Completed</option>
                  <option value="Terminated">Terminated</option>
                </select>
              </div>
              <div>
                <label className="block text-slate-500 mb-1">Client Signatory Name</label>
                <input
                  required
                  value={agrStatusForm.clientSignerName}
                  onChange={(e) =>
                    setAgrStatusForm({ ...agrStatusForm, clientSignerName: e.target.value })
                  }
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-slate-500 mb-1">Client Signatory Designation</label>
                <input
                  value={agrStatusForm.clientSignerDesignation}
                  onChange={(e) =>
                    setAgrStatusForm({
                      ...agrStatusForm,
                      clientSignerDesignation: e.target.value,
                    })
                  }
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditAgreement(null)}
                  className="px-3.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-1.5 rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 font-medium"
                >
                  Save Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 6: CREATE ADVANCE INVOICE FROM AGREEMENT */}
      {advInvAgreement && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <h2 className="text-base font-semibold">Create Draft Advance Invoice</h2>
                <p className="text-xs text-slate-500">
                  From {advInvAgreement.agreementNumber} · {advInvAgreement.customerName}
                </p>
              </div>
              <button type="button" onClick={() => setAdvInvAgreement(null)}>
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateAdvanceInvoice} className="space-y-3 text-xs">
              <div>
                <label className="block text-slate-500 mb-1">Advance Percentage (%)</label>
                <input
                  type="number"
                  min="1"
                  max="100"
                  required
                  value={advPct}
                  onChange={(e) => setAdvPct(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono"
                />
              </div>
              <div>
                <label className="block text-slate-500 mb-1">Invoice Due Date</label>
                <input
                  type="date"
                  required
                  value={advDueDate}
                  onChange={(e) => setAdvDueDate(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono"
                />
              </div>
              <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 font-mono tabular-nums">
                Estimated Advance Subtotal:{' '}
                <strong>
                  {formatCurrency(
                    (advInvAgreement.subtotal * (Math.min(100, Math.max(1, Number(advPct) || 0)) / 100))
                  )}
                </strong>
                {advInvAgreement.gstEnabled && (
                  <div className="text-slate-500 mt-0.5">
                    Includes GST {advInvAgreement.gstRate}% on Draft Service Invoice
                  </div>
                )}
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAdvInvAgreement(null)}
                  className="px-3.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-4 py-1.5 rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 font-medium"
                >
                  {busy ? 'Creating...' : 'Create Draft Invoice'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>

      {/* PRINT / PDF PREVIEW MODAL */}
      {printTarget &&
        (printTarget.mode === 'proposal' ? (
          <ProposalPrintModal
            mode="proposal"
            proposal={printTarget.proposal}
            revisionSnapshot={printTarget.revisionSnapshot}
            bankAccounts={bankAccounts}
            companyProfile={companyProfile}
            onClose={() => setPrintTarget(null)}
          />
        ) : (
          <ProposalPrintModal
            mode="agreement"
            agreement={printTarget.agreement}
            bankAccounts={bankAccounts}
            companyProfile={companyProfile}
            onClose={() => setPrintTarget(null)}
          />
        ))}
    </>
  );
};
