import {
  collection,
  doc,
  getDoc,
  getDocs,
  increment,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  deleteDoc,
  deleteField,
} from 'firebase/firestore';
import {
  EmailAuthProvider,
  reauthenticateWithCredential,
  updatePassword,
  User as FirebaseAuthUser,
} from 'firebase/auth';
import {
  APP_AUTH_DOMAIN,
  appCredentialDocId,
  auth,
  db,
  formatDisplayUsername,
  handleFirestoreError,
  hashAppPassword,
  normalizeAppUsername,
  OperationType,
  resolveAppLoginEmail,
  verifyAppPassword,
} from '../firebase';
import {
  Account,
  AccountSubType,
  AccountType,
  Agreement,
  AgreementStatus,
  Allocation,
  AppCredential,
  AppSession,
  AttendanceLog,
  BillingCycle,
  ChatConversation,
  ChatMessageDirection,
  CompanyBankAccount,
  CompanyProfile,
  ConversationStatus,
  computeLoyaltyTier,
  Customer,
  CustomerStatus,
  Employee,
  EmployeeClaim,
  EmployeeClaimLine,
  EmployeeLeave,
  EmployeeLoan,
  HR_LETTER_TYPES,
  HrLetter,
  HrLetterType,
  HrMobileConfig,
  Invoice,
  InvoiceBankAccountInfo,
  InvoiceBillingMode,
  InvoiceLineItem,
  isInvoicePosted,
  JournalEntry,
  JournalLine,
  LeaveAssignment,
  LeaveType,
  LoyaltyTier,
  Milestone,
  Payment,
  PayrollRun,
  Project,
  ProjectDefinition,
  ProjectType,
  Proposal,
  ProposalDraftTemplate,
  ProposalLineItem,
  ProposalRevisionSnapshot,
  ProposalStatus,
  ProposalType,
  RolePermissionsMap,
  ServiceItem,
  StaffUser,
  Subscription,
  SUBSCRIPTION_DUE_DAYS,
  TodoCategory,
  TodoItem,
  TodoPriority,
  TodoStatus,
  addDaysIso,
  computeTodoNotifyAtIso,
  suggestNextAccountCode,
  todayIso,
} from '../types/cms';
import { companyProfileToBranding, saveCompanyBranding } from '../components/PrintTemplates';
import {
  DEFAULT_HR_LETTER_TEMPLATES,
  DEFAULT_HR_SIGNER,
  pkrSalaryInWords,
  splitLetterBodyAtAcceptance,
} from '../utils/hrLetterUtils';
import {
  matchCustomerToContact,
  normalizePhoneDigits,
  ParsedConversationImport,
  stableHashId,
} from '../utils/chatHistoryParser';
import type { MetaInboundWebhookEvent } from '../types/meta';

function genId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  const ts = Date.now().toString(36);
  return `${prefix}_${ts}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

function advanceDateByCycle(dateStr: string, cycle: BillingCycle): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec((dateStr || '').trim());
  const now = new Date();
  const year = match ? Number(match[1]) : now.getUTCFullYear();
  const month = match ? Number(match[2]) - 1 : now.getUTCMonth();
  const day = match ? Number(match[3]) : now.getUTCDate();
  const offsetMonths = cycle === 'Monthly' ? 1 : cycle === 'Quarterly' ? 3 : 12;
  const totalMonths = year * 12 + month + offsetMonths;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = totalMonths % 12;
  const maxDayInTargetMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  const clampedDay = Math.min(day, maxDayInTargetMonth);
  return new Date(Date.UTC(targetYear, targetMonth, clampedDay)).toISOString().slice(0, 10);
}

export async function deleteRecord(collectionName: string, id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, collectionName, id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `${collectionName}/${id}`);
  }
}

// ==========================================
// UNIFIED CHART OF ACCOUNTS & CUSTOMERS
// ==========================================
export async function saveChartAccount(
  uid: string,
  payload: {
    id?: string;
    code: string;
    name: string;
    level: 1 | 2 | 3;
    accountType: AccountType;
    subType: AccountSubType;
    parentId?: string;
    openingBalance: number;
    // Customer fields when subType === 'Customer'
    contactPerson?: string;
    contactDesignation?: string;
    logoUrl?: string;
    email?: string;
    mobile?: string;
    phone?: string;
    address?: string;
    taxId?: string;
    totalSpent?: number;
    loyaltyTier?: LoyaltyTier;
    customerStatus?: CustomerStatus;
    blacklistReason?: string;
    blacklistedAt?: string;
    blacklistedByName?: string;
    actorName?: string;
  }
): Promise<string> {
  const cleanCode = payload.code.trim();
  const id =
    payload.id ||
    `coa_${cleanCode.replace(/[^a-zA-Z0-9]/g, '_')}_${Date.now().toString(36).slice(-4)}`;
  const now = serverTimestamp();
  const normalBalance =
    payload.accountType === 'Asset' || payload.accountType === 'Expense' ? 'Debit' : 'Credit';
  const effectiveSubType: AccountSubType = payload.level < 3 ? 'Group' : payload.subType;
  const openBal = Number(payload.openingBalance) || 0;

  if (effectiveSubType === 'Customer' && payload.customerStatus === 'Blacklisted') {
    const cleanReason = (payload.blacklistReason || '').trim();
    if (cleanReason.length < 3) {
      throw new Error('Please provide a reason (at least 3 characters) to Blacklist and stop service for this customer.');
    }
  }

  const data: Record<string, unknown> = {
    code: cleanCode,
    name: payload.name.trim(),
    level: payload.level,
    accountType: payload.accountType,
    subType: effectiveSubType,
    normalBalance,
    balance: payload.level === 3 ? openBal : 0,
    isSystem: false,
    updatedAt: now,
  };
  if (payload.parentId) data.parentId = payload.parentId;

  if (effectiveSubType === 'Customer') {
    const spent = Number(payload.totalSpent) || 0;
    const tier = payload.loyaltyTier || computeLoyaltyTier(spent);
    data.contactPerson = (payload.contactPerson || 'Primary Contact').trim();
    if (payload.contactDesignation?.trim()) {
      data.contactDesignation = payload.contactDesignation.trim().slice(0, 80);
    } else if (payload.id) {
      data.contactDesignation = deleteField();
    }
    if (payload.logoUrl?.trim()) {
      data.logoUrl = payload.logoUrl.trim().slice(0, 35000);
    } else if (payload.id) {
      data.logoUrl = deleteField();
    }
    data.email = (payload.email || 'billing@client.pk').trim();
    data.mobile = (payload.mobile || '+92-300-0000000').trim();
    if (payload.phone) data.phone = payload.phone.trim();
    if (payload.address) data.address = payload.address.trim();
    if (payload.taxId) data.taxId = payload.taxId.trim();
    data.openingBalance = openBal;
    data.totalSpent = spent;
    data.loyaltyTier = tier;
    data.loyaltyPoints = Math.round(spent / 100);
    const nextStatus: CustomerStatus = payload.customerStatus || 'Active';
    data.customerStatus = nextStatus;
    if (nextStatus === 'Blacklisted') {
      data.blacklistReason = (payload.blacklistReason || '').trim().slice(0, 500);
      data.blacklistedAt = (payload.blacklistedAt || new Date().toISOString()).slice(0, 40);
      data.blacklistedByName = (payload.blacklistedByName || payload.actorName || 'Workspace User')
        .trim()
        .slice(0, 100);
    } else if (payload.id) {
      data.blacklistReason = deleteField();
      data.blacklistedAt = deleteField();
      data.blacklistedByName = deleteField();
    }
  }

  try {
    const batch = writeBatch(db);
    if (payload.id) {
      batch.update(doc(db, 'accounts', id), data);
    } else {
      batch.set(doc(db, 'accounts', id), {
        ...data,
        ownerUid: uid,
        createdAt: now,
      });
    }
    await batch.commit();
    if (typeof window !== 'undefined') {
      window.localStorage.removeItem('axiomledger_coa_cleared');
    }
    return id;
  } catch (err) {
    handleFirestoreError(err, payload.id ? OperationType.UPDATE : OperationType.CREATE, `accounts/${id}`);
  }
}

export async function updateCustomerBlacklistStatus(
  accountId: string,
  opts: { blacklist: boolean; reason?: string; actorName?: string }
): Promise<void> {
  const cleanReason = (opts.reason || '').trim();
  if (opts.blacklist && cleanReason.length < 3) {
    throw new Error('Please enter a Stop Service / Blacklist reason (at least 3 characters).');
  }
  try {
    await updateDoc(
      doc(db, 'accounts', accountId),
      opts.blacklist
        ? {
            customerStatus: 'Blacklisted',
            blacklistReason: cleanReason.slice(0, 500),
            blacklistedAt: new Date().toISOString().slice(0, 40),
            blacklistedByName: (opts.actorName || 'Workspace User').trim().slice(0, 100),
            updatedAt: serverTimestamp(),
          }
        : {
            customerStatus: 'Active',
            blacklistReason: deleteField(),
            blacklistedAt: deleteField(),
            blacklistedByName: deleteField(),
            updatedAt: serverTimestamp(),
          }
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `accounts/${accountId}`);
  }
}

export interface TwoLevelCoaDraftRow {
  id: string;
  code: string;
  name: string;
  level: 1 | 2;
  accountType: AccountType;
  subType: 'Group';
  parentId?: string;
  normalBalance: 'Debit' | 'Credit';
  isSystem: boolean;
}

export async function saveTwoLevelCoaAccounts(
  uid: string,
  draftRows: TwoLevelCoaDraftRow[],
  existingAccounts: Account[]
): Promise<number> {
  if (draftRows.length === 0) return 0;
  const now = serverTimestamp();
  const existingIds = new Set(existingAccounts.map((a) => a.id));

  try {
    const batch = writeBatch(db);
    let saved = 0;
    for (const row of draftRows) {
      const cleanCode = row.code.trim();
      const cleanName = row.name.trim();
      if (!cleanCode || !cleanName) continue;
      const ref = doc(db, 'accounts', row.id);
      if (existingIds.has(row.id)) {
        batch.update(ref, {
          code: cleanCode,
          name: cleanName,
          level: row.level,
          accountType: row.accountType,
          subType: 'Group',
          ...(row.parentId ? { parentId: row.parentId } : {}),
          normalBalance: row.normalBalance,
          updatedAt: now,
        });
      } else {
        batch.set(ref, {
          code: cleanCode,
          name: cleanName,
          level: row.level,
          accountType: row.accountType,
          subType: 'Group',
          ...(row.parentId ? { parentId: row.parentId } : {}),
          normalBalance: row.normalBalance,
          balance: 0,
          isSystem: Boolean(row.isSystem),
          ownerUid: uid,
          createdAt: now,
          updatedAt: now,
        });
      }
      saved++;
    }
    await batch.commit();
    if (typeof window !== 'undefined') {
      window.localStorage.removeItem('axiomledger_coa_cleared');
    }
    return saved;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'accounts');
  }
}

export async function clearChartAccounts(
  accounts: Account[],
  allowSystemDelete: boolean
): Promise<number> {
  const targets = allowSystemDelete ? accounts : accounts.filter((a) => !a.isSystem);
  if (targets.length === 0) return 0;

  try {
    const chunkSize = 400;
    for (let i = 0; i < targets.length; i += chunkSize) {
      const batch = writeBatch(db);
      for (const acc of targets.slice(i, i + chunkSize)) {
        batch.delete(doc(db, 'accounts', acc.id));
      }
      await batch.commit();
    }
    if (allowSystemDelete && typeof window !== 'undefined') {
      window.localStorage.setItem('axiomledger_coa_cleared', '1');
    }
    return targets.length;
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, 'accounts');
  }
}

// ==========================================
// SERVICE ITEM LIST (WITH LICENSE AGREEMENTS & TERMS)
// ==========================================
export async function saveServiceItem(
  uid: string,
  payload: Omit<ServiceItem, 'id' | 'ownerUid' | 'createdAt' | 'updatedAt'> & { id?: string }
): Promise<string> {
  const id = payload.id || genId('svc');
  const now = serverTimestamp();

  const data: Record<string, unknown> = {
    itemCode: payload.itemCode.trim(),
    itemName: payload.itemName.trim(),
    itemCategory: payload.itemCategory.trim(),
    serviceType: payload.serviceType,
    rate: Number(payload.rate) || 0,
    isApplicationLicense: Boolean(payload.isApplicationLicense),
    status: payload.status || 'Active',
    updatedAt: now,
  };
  if (payload.description) data.description = payload.description.trim();
  if (payload.agreementDescription) data.agreementDescription = payload.agreementDescription.trim();
  if (payload.termsAndConditions) data.termsAndConditions = payload.termsAndConditions.trim();

  try {
    const batch = writeBatch(db);
    if (payload.id) {
      batch.update(doc(db, 'serviceItems', id), data);
    } else {
      batch.set(doc(db, 'serviceItems', id), { ...data, ownerUid: uid, createdAt: now });
    }
    await batch.commit();
    return id;
  } catch (err) {
    handleFirestoreError(err, payload.id ? OperationType.UPDATE : OperationType.CREATE, `serviceItems/${id}`);
  }
}

// ==========================================
// PROJECT LIST (DEFINITIONS) & CUSTOMER ATTACHMENTS
// ==========================================
export async function saveProjectDefinition(
  uid: string,
  payload: Omit<ProjectDefinition, 'id' | 'ownerUid' | 'createdAt' | 'updatedAt'> & { id?: string }
): Promise<string> {
  const id = payload.id || genId('pdef');
  const now = serverTimestamp();

  const data: Record<string, unknown> = {
    projectCode: payload.projectCode.trim(),
    name: payload.name.trim(),
    projectType: payload.projectType,
    defaultSupportModel: payload.defaultSupportModel,
    defaultMonthlyFee: Number(payload.defaultMonthlyFee) || 0,
    defaultContractValue: Number(payload.defaultContractValue) || 0,
    status: payload.status || 'Active',
    updatedAt: now,
  };
  if (payload.description?.trim()) {
    data.description = payload.description.trim().slice(0, 600);
  }

  try {
    const batch = writeBatch(db);
    if (payload.id) {
      batch.update(doc(db, 'projectDefinitions', id), data);
    } else {
      batch.set(doc(db, 'projectDefinitions', id), {
        ...data,
        ownerUid: uid,
        createdAt: now,
      });
    }
    await batch.commit();
    return id;
  } catch (err) {
    handleFirestoreError(
      err,
      payload.id ? OperationType.UPDATE : OperationType.CREATE,
      `projectDefinitions/${id}`
    );
  }
}

export async function saveProject(
  uid: string,
  payload: Omit<Project, 'id' | 'ownerUid' | 'createdAt' | 'updatedAt'> & { id?: string }
): Promise<string> {
  const id = payload.id || genId('proj');
  const now = serverTimestamp();

  const data: Record<string, unknown> = {
    customerId: payload.customerId,
    customerName: payload.customerName,
    code: payload.code.trim(),
    name: payload.name.trim(),
    supportModel: payload.supportModel,
    supportMonthlyFee: Number(payload.supportMonthlyFee) || 0,
    slaResponseHours: Number(payload.slaResponseHours) || 8,
    contractValue: Number(payload.contractValue) || 0,
    status: payload.status,
    progress: Math.min(100, Math.max(0, Number(payload.progress) || 0)),
    updatedAt: now,
  };
  if (payload.projectDefId) data.projectDefId = payload.projectDefId;
  if (payload.projectType) data.projectType = payload.projectType;
  if (payload.startDate) data.startDate = payload.startDate;
  if (payload.targetDate) data.targetDate = payload.targetDate;
  if (payload.description) data.description = payload.description.trim().slice(0, 500);

  try {
    const batch = writeBatch(db);
    if (payload.id) {
      batch.update(doc(db, 'projects', id), data);
    } else {
      batch.set(doc(db, 'projects', id), { ...data, ownerUid: uid, createdAt: now });
    }
    await batch.commit();
    return id;
  } catch (err) {
    handleFirestoreError(err, payload.id ? OperationType.UPDATE : OperationType.CREATE, `projects/${id}`);
  }
}

export async function attachProjectsToCustomer(
  uid: string,
  customer: Customer,
  definitions: ProjectDefinition[],
  existingProjects: Project[],
  options?: {
    startDate?: string;
    targetDate?: string;
    slaResponseHours?: number;
    projectTypeOverride?: ProjectType;
  }
): Promise<string[]> {
  if (definitions.length === 0) return [];
  const now = serverTimestamp();
  const batch = writeBatch(db);
  const createdIds: string[] = [];

  for (const def of definitions) {
    const id = genId('proj');
    const existingForCode = existingProjects.filter(
      (p) => p.code === def.projectCode || p.code.startsWith(`${def.projectCode}-`)
    ).length;
    const assignedCode =
      existingForCode === 0
        ? def.projectCode
        : `${def.projectCode}-${String(existingForCode + createdIds.length + 1).padStart(2, '0')}`;

    const data: Record<string, unknown> = {
      projectDefId: def.id,
      customerId: customer.id,
      customerName: customer.companyName,
      code: assignedCode.slice(0, 32),
      name: def.name.slice(0, 140),
      projectType: options?.projectTypeOverride || def.projectType,
      supportModel: def.defaultSupportModel,
      supportMonthlyFee: Number(def.defaultMonthlyFee) || 0,
      slaResponseHours: Number(options?.slaResponseHours) || 4,
      contractValue: Number(def.defaultContractValue) || 0,
      status: 'In Progress',
      progress: 10,
      ownerUid: uid,
      createdAt: now,
      updatedAt: now,
    };
    if (options?.startDate) data.startDate = options.startDate;
    if (options?.targetDate) data.targetDate = options.targetDate;
    if (def.description) data.description = def.description.slice(0, 500);

    batch.set(doc(db, 'projects', id), data);
    createdIds.push(id);
  }

  try {
    await batch.commit();
    return createdIds;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'projects');
  }
}

export async function createMilestone(
  uid: string,
  payload: Omit<Milestone, 'id' | 'ownerUid' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const id = genId('ms');
  const now = serverTimestamp();
  const data: Record<string, unknown> = {
    projectId: payload.projectId,
    customerId: payload.customerId,
    title: payload.title.trim(),
    dueDate: payload.dueDate,
    billingAmount: Number(payload.billingAmount) || 0,
    status: payload.status,
    ownerUid: uid,
    createdAt: now,
    updatedAt: now,
  };
  if (payload.deliverables) data.deliverables = payload.deliverables.trim();

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'milestones', id), data);
    await batch.commit();
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `milestones/${id}`);
  }
}

export async function updateMilestoneStatus(
  id: string,
  status: Milestone['status'],
  invoiceId?: string
): Promise<void> {
  try {
    const updateData: Record<string, unknown> = {
      status,
      updatedAt: serverTimestamp(),
    };
    if (invoiceId) updateData.invoiceId = invoiceId;
    await updateDoc(doc(db, 'milestones', id), updateData);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `milestones/${id}`);
  }
}

export async function createAllocation(
  uid: string,
  payload: Omit<Allocation, 'id' | 'ownerUid' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const id = genId('alloc');
  const now = serverTimestamp();
  const data: Record<string, unknown> = {
    projectId: payload.projectId,
    projectName: payload.projectName,
    employeeId: payload.employeeId,
    employeeName: payload.employeeName,
    roleOnProject: payload.roleOnProject.trim(),
    allocationPct: Math.min(100, Math.max(1, Number(payload.allocationPct) || 50)),
    hourlyRate: Number(payload.hourlyRate) || 0,
    status: payload.status || 'Active',
    ownerUid: uid,
    createdAt: now,
    updatedAt: now,
  };
  if (payload.startDate) data.startDate = payload.startDate;
  if (payload.endDate) data.endDate = payload.endDate;

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'allocations', id), data);
    await batch.commit();
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `allocations/${id}`);
  }
}

// ==========================================
// SUBSCRIPTIONS & RENEWAL BILLING
// ==========================================
export async function createSubscription(
  uid: string,
  payload: Omit<Subscription, 'id' | 'ownerUid' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const id = genId('sub');
  const now = serverTimestamp();
  const data: Record<string, unknown> = {
    customerId: payload.customerId,
    customerName: payload.customerName,
    planName: payload.planName.trim(),
    billingCycle: payload.billingCycle,
    amount: Number(payload.amount) || 0,
    nextBillingDate: payload.nextBillingDate,
    autoRenew: Boolean(payload.autoRenew),
    status: payload.status || 'Active',
    ownerUid: uid,
    createdAt: now,
    updatedAt: now,
  };
  if (payload.projectId) data.projectId = payload.projectId;
  if (payload.supportTier) data.supportTier = payload.supportTier;
  if (payload.startDate) data.startDate = payload.startDate;

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'subscriptions', id), data);
    await batch.commit();
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `subscriptions/${id}`);
  }
}

export async function updateSubscription(
  id: string,
  payload: {
    customerId: string;
    customerName: string;
    projectId?: string;
    planName: string;
    billingCycle: BillingCycle;
    amount: number;
    supportTier?: string;
    nextBillingDate: string;
    autoRenew: boolean;
    status: Subscription['status'];
  }
): Promise<void> {
  const data: Record<string, unknown> = {
    customerId: payload.customerId,
    customerName: payload.customerName.trim().slice(0, 120),
    projectId: payload.projectId ? payload.projectId : deleteField(),
    planName: payload.planName.trim().slice(0, 120),
    billingCycle: payload.billingCycle,
    amount: Math.max(0, Number(payload.amount) || 0),
    supportTier: payload.supportTier ? payload.supportTier.trim().slice(0, 80) : deleteField(),
    nextBillingDate: payload.nextBillingDate.slice(0, 20),
    autoRenew: Boolean(payload.autoRenew),
    status: payload.status,
    updatedAt: serverTimestamp(),
  };

  try {
    await updateDoc(doc(db, 'subscriptions', id), data);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `subscriptions/${id}`);
  }
}

export interface SubscriptionBillingRunResult {
  invoiceId: string;
  invoiceNumber: string;
  dueDate: string;
  skipped?: boolean;
}

export interface AutoSchedulePostingSummary {
  postedCount: number;
  skippedCount: number;
  postedInvoices: Array<{
    subscriptionId: string;
    invoiceId: string;
    invoiceNumber: string;
    customerName: string;
    planName: string;
    amount: number;
    dueDate: string;
  }>;
}

function resolveDefaultSubscriptionBanks(bankAccounts?: CompanyBankAccount[]): InvoiceBankAccountInfo[] {
  return resolveActiveBankSnapshots(bankAccounts);
}

export async function runSubscriptionBilling(
  uid: string,
  subscription: Subscription,
  accounts: Account[],
  customerPreviousBalance: number,
  options?: {
    bankAccounts?: CompanyBankAccount[];
    isAutoScheduled?: boolean;
    issueDateOverride?: string;
  }
): Promise<SubscriptionBillingRunResult> {
  const now = serverTimestamp();
  const issueDate = options?.issueDateOverride || todayIso();
  const dueDate = addDaysIso(issueDate, SUBSCRIPTION_DUE_DAYS);
  const isAuto = Boolean(options?.isAutoScheduled);
  const cycleTag = (subscription.nextBillingDate || issueDate).replace(/[^0-9]/g, '') || issueDate.replace(/[^0-9]/g, '');
  const invId = isAuto
    ? `inv_sub_${subscription.id}_${cycleTag}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 100)
    : genId('inv');
  const jeId = isAuto
    ? `je_sub_${subscription.id}_${cycleTag}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 100)
    : genId('je');
  const uniqueSuffix = `${Date.now().toString().slice(-4)}${Math.floor(10 + Math.random() * 89)}`;
  const invNum = `INV-SUB-${uniqueSuffix}`;
  const jeNum = `JE-SUB-${uniqueSuffix}`;

  const custAccount =
    accounts.find((a) => a.id === subscription.customerId) ||
    accounts.find((a) => a.subType === 'Customer');
  const subRevAccount =
    accounts.find((a) => a.code === '04-001-0002') ||
    accounts.find((a) => a.accountType === 'Revenue' && a.level === 3);

  const bankAccountsClean = resolveDefaultSubscriptionBanks(options?.bankAccounts);
  const prevBal = Math.max(0, Number(customerPreviousBalance) || 0);

  const buildInvoiceDoc = (sub: Subscription, nextPostedAtIso: string) => {
    const amount = Math.max(0, Number(sub.amount) || 0);
    const willPostGl = Boolean(custAccount && subRevAccount && amount > 0);
    const totalAmount = Number((amount + prevBal).toFixed(2));
    return {
      willPostGl,
      amount,
      invDoc: {
        invoiceNumber: invNum,
        customerId: sub.customerId,
        customerName: sub.customerName,
        subscriptionId: sub.id,
        ...(sub.projectId ? { projectId: sub.projectId } : {}),
        billingMode: 'service' as InvoiceBillingMode,
        issueDate,
        dueDate,
        lineItems: [
          {
            lineType: 'service' as const,
            description: `${sub.planName} (${sub.billingCycle} Billing Cycle)`,
            qty: 1,
            unitPrice: amount,
            total: amount,
          },
        ],
        includePreviousBalance: prevBal > 0,
        previousBalanceAmount: prevBal,
        discountType: 'Fixed' as const,
        discountValue: 0,
        discountAmount: 0,
        taxRate: 0,
        taxAmount: 0,
        subtotal: amount,
        totalAmount,
        paidAmount: 0,
        balanceDue: totalAmount,
        status: 'Sent' as const,
        isPosted: willPostGl,
        ...(willPostGl ? { postedJournalEntryId: jeId, postedAt: nextPostedAtIso } : {}),
        showBankAccounts: bankAccountsClean.length > 0,
        ...(bankAccountsClean.length > 0 ? { paymentBankAccounts: bankAccountsClean } : {}),
        reminderCount: 0,
        notes: isAuto
          ? `Auto-scheduled ${sub.billingCycle} subscription invoice (Due +${SUBSCRIPTION_DUE_DAYS} days on ${dueDate}).`
          : `Generated from ${sub.billingCycle} subscription plan (Due +${SUBSCRIPTION_DUE_DAYS} days on ${dueDate}).`,
        ownerUid: uid,
        createdAt: now,
        updatedAt: now,
      },
    };
  };

  try {
    if (isAuto) {
      let skipped = false;
      await runTransaction(db, async (tx) => {
        const subRef = doc(db, 'subscriptions', subscription.id);
        const invRef = doc(db, 'invoices', invId);
        const [subSnap, invSnap] = await Promise.all([tx.get(subRef), tx.get(invRef)]);
        if (!subSnap.exists() || invSnap.exists()) {
          skipped = true;
          return;
        }
        const freshSub = { id: subSnap.id, ...(subSnap.data() as Omit<Subscription, 'id'>) } as Subscription;
        if (
          freshSub.status !== 'Active' ||
          !freshSub.autoRenew ||
          !freshSub.nextBillingDate ||
          freshSub.nextBillingDate > issueDate
        ) {
          skipped = true;
          return;
        }

        const nextDate = advanceDateByCycle(freshSub.nextBillingDate, freshSub.billingCycle);
        const { willPostGl, amount, invDoc } = buildInvoiceDoc(freshSub, new Date().toISOString());

        tx.set(invRef, invDoc);
        tx.update(subRef, {
          nextBillingDate: nextDate,
          updatedAt: now,
        });

        if (willPostGl && custAccount && subRevAccount) {
          tx.set(doc(db, 'journalEntries', jeId), {
            entryNumber: jeNum,
            entryDate: issueDate,
            description: `Subscription Auto-Schedule Billing — ${freshSub.customerName} (${invNum})`,
            referenceType: 'Subscription',
            referenceId: invId,
            lines: [
              {
                accountId: custAccount.id,
                accountCode: custAccount.code,
                accountName: custAccount.name,
                debit: amount,
                credit: 0,
                memo: 'Customer receivable accrual',
              },
              {
                accountId: subRevAccount.id,
                accountCode: subRevAccount.code,
                accountName: subRevAccount.name,
                debit: 0,
                credit: amount,
                memo: `${freshSub.billingCycle} recurring revenue`,
              },
            ],
            totalDebit: amount,
            totalCredit: amount,
            status: 'Posted',
            ownerUid: uid,
            createdAt: now,
          });
          tx.update(doc(db, 'accounts', custAccount.id), {
            balance: increment(amount),
            updatedAt: now,
          });
          tx.update(doc(db, 'accounts', subRevAccount.id), {
            balance: increment(amount),
            updatedAt: now,
          });
        }
      });

      return { invoiceId: invId, invoiceNumber: invNum, dueDate, skipped };
    }

    const nextDate = advanceDateByCycle(subscription.nextBillingDate, subscription.billingCycle);
    const { willPostGl, amount, invDoc } = buildInvoiceDoc(subscription, new Date().toISOString());
    const batch = writeBatch(db);
    batch.set(doc(db, 'invoices', invId), invDoc);

    batch.update(doc(db, 'subscriptions', subscription.id), {
      nextBillingDate: nextDate,
      updatedAt: now,
    });

    if (willPostGl && custAccount && subRevAccount) {
      batch.set(doc(db, 'journalEntries', jeId), {
        entryNumber: jeNum,
        entryDate: issueDate,
        description: `Subscription Renewal Billing — ${subscription.customerName} (${invNum})`,
        referenceType: 'Subscription',
        referenceId: invId,
        lines: [
          {
            accountId: custAccount.id,
            accountCode: custAccount.code,
            accountName: custAccount.name,
            debit: amount,
            credit: 0,
            memo: 'Customer receivable accrual',
          },
          {
            accountId: subRevAccount.id,
            accountCode: subRevAccount.code,
            accountName: subRevAccount.name,
            debit: 0,
            credit: amount,
            memo: `${subscription.billingCycle} recurring revenue`,
          },
        ],
        totalDebit: amount,
        totalCredit: amount,
        status: 'Posted',
        ownerUid: uid,
        createdAt: now,
      });

      batch.update(doc(db, 'accounts', custAccount.id), {
        balance: increment(amount),
        updatedAt: now,
      });
      batch.update(doc(db, 'accounts', subRevAccount.id), {
        balance: increment(amount),
        updatedAt: now,
      });
    }

    await batch.commit();
    return { invoiceId: invId, invoiceNumber: invNum, dueDate };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `subscriptions/${subscription.id}`);
  }
}

export async function runDueSubscriptionSchedules(
  uid: string,
  subscriptions: Subscription[],
  accounts: Account[],
  customers: Customer[],
  invoices: Invoice[],
  bankAccounts?: CompanyBankAccount[]
): Promise<AutoSchedulePostingSummary> {
  const today = todayIso();
  const dueSubscriptions = subscriptions.filter(
    (s) =>
      s.status === 'Active' &&
      s.autoRenew === true &&
      Boolean(s.nextBillingDate) &&
      s.nextBillingDate <= today
  );

  const postedInvoices: AutoSchedulePostingSummary['postedInvoices'] = [];
  let skippedCount = 0;
  const extraUnpaidByCustomer: Record<string, number> = {};

  for (const sub of dueSubscriptions) {
    const cust = customers.find((c) => c.id === sub.customerId);
    if (cust?.status === 'Blacklisted') {
      skippedCount++;
      continue;
    }

    const cycleTag = sub.nextBillingDate.replace(/[^0-9]/g, '') || today.replace(/[^0-9]/g, '');
    const expectedInvId = `inv_sub_${sub.id}_${cycleTag}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 100);
    if (invoices.some((i) => i.id === expectedInvId)) {
      skippedCount++;
      continue;
    }

    const unpaid = invoices
      .filter((i) => i.customerId === sub.customerId && i.status !== 'Paid' && isInvoicePosted(i))
      .reduce((s, i) => s + (Number(i.balanceDue) || 0), 0);
    const prevBal = Math.max(
      0,
      Number(((cust?.openingBalance || 0) + unpaid + (extraUnpaidByCustomer[sub.customerId] || 0)).toFixed(2))
    );

    const res = await runSubscriptionBilling(uid, sub, accounts, prevBal, {
      bankAccounts,
      isAutoScheduled: true,
      issueDateOverride: today,
    });

    if (res.skipped) {
      skippedCount++;
      continue;
    }

    extraUnpaidByCustomer[sub.customerId] =
      (extraUnpaidByCustomer[sub.customerId] || 0) + (Number(sub.amount) || 0);
    postedInvoices.push({
      subscriptionId: sub.id,
      invoiceId: res.invoiceId,
      invoiceNumber: res.invoiceNumber,
      customerName: sub.customerName,
      planName: sub.planName,
      amount: Number(sub.amount) || 0,
      dueDate: res.dueDate,
    });
  }

  return {
    postedCount: postedInvoices.length,
    skippedCount,
    postedInvoices,
  };
}

// ==========================================
// SERVICE INVOICING, PAYMENTS & REMINDERS
// ==========================================
// PAYMENT BANK ACCOUNTS (FOR SERVICE INVOICES)
// ==========================================
function sanitizePaymentBankAccounts(list?: InvoiceBankAccountInfo[]): InvoiceBankAccountInfo[] {
  if (!Array.isArray(list)) return [];
  return list
    .filter((b) => b && b.id && b.bankName?.trim() && b.accountTitle?.trim() && b.accountNumber?.trim())
    .slice(0, 2)
    .map((b) => ({
      id: b.id,
      bankName: b.bankName.trim(),
      accountTitle: b.accountTitle.trim(),
      accountNumber: b.accountNumber.trim(),
      ...(b.iban?.trim() ? { iban: b.iban.trim() } : {}),
      ...(b.branchName?.trim() ? { branchName: b.branchName.trim() } : {}),
    }));
}

export function resolveActiveBankSnapshots(bankAccounts?: CompanyBankAccount[]): InvoiceBankAccountInfo[] {
  if (!Array.isArray(bankAccounts) || bankAccounts.length === 0) return [];
  const active = bankAccounts.filter((b) => b.status === 'Active');
  const ordered = [
    ...active.filter((b) => b.isDefault),
    ...active.filter((b) => !b.isDefault),
  ];
  return sanitizePaymentBankAccounts(
    ordered.map((b) => ({
      id: b.id,
      bankName: b.bankName,
      accountTitle: b.accountTitle,
      accountNumber: b.accountNumber,
      iban: b.iban,
      branchName: b.branchName,
    }))
  );
}

export interface CurrentMonthInvoiceSyncResult {
  updatedCount: number;
  targetMonth: string;
  targetDueDate: string;
  invoiceNumbers: string[];
}

export async function syncCurrentMonthInvoicesDueAndBanks(
  invoices: Invoice[],
  bankAccounts: CompanyBankAccount[],
  targetMonthPrefix = '2026-12',
  targetDueDate = '2026-12-10'
): Promise<CurrentMonthInvoiceSyncResult> {
  const activeBanks = resolveActiveBankSnapshots(bankAccounts);
  const activeIdSet = new Set(bankAccounts.filter((b) => b.status === 'Active').map((b) => b.id));
  const currentMonthInvoices = invoices.filter((inv) =>
    (inv.issueDate || '').trim().startsWith(targetMonthPrefix)
  );

  const updatesNeeded: Array<{ id: string; invoiceNumber: string; patch: Record<string, unknown> }> = [];

  for (const inv of currentMonthInvoices) {
    const needsDue = inv.dueDate !== targetDueDate;
    const targetBankCount = Math.min(2, activeBanks.length);
    const currentValidActiveCount = Array.isArray(inv.paymentBankAccounts)
      ? activeIdSet.size === 0
        ? inv.paymentBankAccounts.length
        : inv.paymentBankAccounts.filter((b) => activeIdSet.has(b.id)).length
      : 0;
    const needsBanks =
      activeBanks.length > 0 &&
      (currentValidActiveCount < targetBankCount || inv.showBankAccounts === false);

    if (!needsDue && !needsBanks) continue;

    const patch: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };
    if (needsDue) {
      patch.dueDate = targetDueDate;
    }
    if (needsBanks) {
      patch.showBankAccounts = true;
      patch.paymentBankAccounts = activeBanks;
    }
    updatesNeeded.push({ id: inv.id, invoiceNumber: inv.invoiceNumber, patch });
  }

  if (updatesNeeded.length === 0) {
    return {
      updatedCount: 0,
      targetMonth: targetMonthPrefix,
      targetDueDate,
      invoiceNumbers: [],
    };
  }

  try {
    const chunkSize = 400;
    for (let i = 0; i < updatesNeeded.length; i += chunkSize) {
      const batch = writeBatch(db);
      for (const item of updatesNeeded.slice(i, i + chunkSize)) {
        batch.update(doc(db, 'invoices', item.id), item.patch);
      }
      await batch.commit();
    }
    return {
      updatedCount: updatesNeeded.length,
      targetMonth: targetMonthPrefix,
      targetDueDate,
      invoiceNumbers: updatesNeeded.map((u) => u.invoiceNumber),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, 'invoices');
  }
}

export async function createCompanyBankAccount(
  uid: string,
  payload: {
    bankName: string;
    accountTitle: string;
    accountNumber: string;
    iban?: string;
    branchName?: string;
    isDefault?: boolean;
    status?: 'Active' | 'Inactive';
  }
): Promise<string> {
  const id = genId('bank');
  const now = serverTimestamp();
  try {
    const docData: Record<string, unknown> = {
      bankName: payload.bankName.trim(),
      accountTitle: payload.accountTitle.trim(),
      accountNumber: payload.accountNumber.trim(),
      isDefault: Boolean(payload.isDefault),
      status: payload.status || 'Active',
      ownerUid: uid,
      createdAt: now,
      updatedAt: now,
    };
    if (payload.iban?.trim()) docData.iban = payload.iban.trim();
    if (payload.branchName?.trim()) docData.branchName = payload.branchName.trim();
    await setDoc(doc(db, 'bankAccounts', id), docData);
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `bankAccounts/${id}`);
  }
}

export async function updateCompanyBankAccount(
  accountId: string,
  payload: {
    bankName: string;
    accountTitle: string;
    accountNumber: string;
    iban?: string;
    branchName?: string;
    isDefault: boolean;
    status: 'Active' | 'Inactive';
  }
): Promise<void> {
  try {
    await updateDoc(doc(db, 'bankAccounts', accountId), {
      bankName: payload.bankName.trim(),
      accountTitle: payload.accountTitle.trim(),
      accountNumber: payload.accountNumber.trim(),
      iban: payload.iban?.trim() ? payload.iban.trim() : deleteField(),
      branchName: payload.branchName?.trim() ? payload.branchName.trim() : deleteField(),
      isDefault: Boolean(payload.isDefault),
      status: payload.status,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `bankAccounts/${accountId}`);
  }
}

export async function deleteCompanyBankAccount(accountId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'bankAccounts', accountId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `bankAccounts/${accountId}`);
  }
}

function sanitizeInvoiceLineItems(items: InvoiceLineItem[]): InvoiceLineItem[] {
  return items.slice(0, 30).map((li) => {
    const isEmp = li.lineType === 'employee_hours' || Boolean(li.employeeId);
    const rawQty = Number(isEmp ? li.workingHours ?? li.qty : li.qty);
    const qty = Number.isFinite(rawQty) && rawQty > 0 ? Number(rawQty.toFixed(2)) : 1;
    const rawRate = Number(isEmp ? li.hourlyRate ?? li.unitPrice : li.unitPrice);
    const unitPrice = Number.isFinite(rawRate) && rawRate >= 0 ? Number(rawRate.toFixed(2)) : 0;
    const total = Number((qty * unitPrice).toFixed(2));

    if (isEmp) {
      return {
        lineType: 'employee_hours',
        ...(li.employeeId ? { employeeId: li.employeeId } : {}),
        ...(li.employeeCode ? { employeeCode: li.employeeCode.trim() } : {}),
        ...(li.employeeName ? { employeeName: li.employeeName.trim() } : {}),
        ...(li.employeeDesignation ? { employeeDesignation: li.employeeDesignation.trim() } : {}),
        ...(li.roleOnProject ? { roleOnProject: li.roleOnProject.trim() } : {}),
        ...(li.periodFrom ? { periodFrom: li.periodFrom.trim() } : {}),
        ...(li.periodTo ? { periodTo: li.periodTo.trim() } : {}),
        ...(li.taskDetails?.trim() ? { taskDetails: li.taskDetails.trim() } : {}),
        workingHours: qty,
        hourlyRate: unitPrice,
        description:
          li.description.trim() ||
          (li.employeeName ? `${li.employeeName.trim()} — Working Hours` : 'Employee Working Hours'),
        qty,
        unitPrice,
        total,
      };
    }

    return {
      lineType: 'service',
      ...(li.serviceItemId ? { serviceItemId: li.serviceItemId } : {}),
      ...(li.serviceType ? { serviceType: li.serviceType } : {}),
      ...(li.taskDetails?.trim() ? { taskDetails: li.taskDetails.trim() } : {}),
      description: li.description.trim() || 'Engineering Service',
      qty,
      unitPrice,
      total,
    };
  });
}

function resolveInvoiceBillingMode(
  requested: InvoiceBillingMode | undefined,
  cleanLines: InvoiceLineItem[]
): InvoiceBillingMode {
  if (requested === 'service' || requested === 'employee_hours' || requested === 'combined') {
    return requested;
  }
  const empCount = cleanLines.filter((l) => l.lineType === 'employee_hours').length;
  if (empCount === 0) return 'service';
  if (empCount === cleanLines.length) return 'employee_hours';
  return 'combined';
}

export async function createInvoice(
  uid: string,
  payload: {
    invoiceNumber?: string;
    customerId: string;
    customerName: string;
    projectId?: string;
    milestoneId?: string;
    billingMode?: InvoiceBillingMode;
    issueDate: string;
    dueDate: string;
    lineItems: InvoiceLineItem[];
    includePreviousBalance: boolean;
    previousBalanceAmount: number;
    discountType: 'Percentage' | 'Fixed';
    discountValue: number;
    taxRate: number;
    showBankAccounts?: boolean;
    paymentBankAccounts?: InvoiceBankAccountInfo[];
    agreementDescription?: string;
    termsAndConditions?: string;
    notes?: string;
    status?: Invoice['status'];
    postToLedger?: boolean;
  },
  accounts: Account[]
): Promise<string> {
  const id = genId('inv');
  const jeId = genId('je');
  const now = serverTimestamp();
  const invNum =
    payload.invoiceNumber?.trim() ||
    `INV-${new Date().getFullYear()}-${Math.floor(100 + Math.random() * 899)}`;

  const cleanLines = sanitizeInvoiceLineItems(payload.lineItems);
  const resolvedBillingMode = resolveInvoiceBillingMode(payload.billingMode, cleanLines);

  const subtotal = Number(cleanLines.reduce((s, li) => s + li.total, 0).toFixed(2));
  const discountAmount =
    payload.discountType === 'Percentage'
      ? Number(((subtotal * Math.min(100, Math.max(0, payload.discountValue))) / 100).toFixed(2))
      : Number(Math.min(subtotal, Math.max(0, payload.discountValue)).toFixed(2));

  const discounted = Math.max(0, subtotal - discountAmount);
  const taxRate = Math.min(100, Math.max(0, Number(payload.taxRate) || 0));
  const taxAmount = Number(((discounted * taxRate) / 100).toFixed(2));
  const prevBal = payload.includePreviousBalance ? Math.max(0, Number(payload.previousBalanceAmount) || 0) : 0;
  const totalAmount = Number((discounted + taxAmount + prevBal).toFixed(2));
  const currentChargesOnly = Number((discounted + taxAmount).toFixed(2));

  const shouldPost = payload.postToLedger ?? payload.status !== 'Draft';
  const custAccount = accounts.find((a) => a.id === payload.customerId) || accounts.find((a) => a.subType === 'Customer');
  const revAccount =
    accounts.find((a) => a.code === '04-001-0001') ||
    accounts.find((a) => a.accountType === 'Revenue' && a.level === 3);
  const willPostGl = Boolean(shouldPost && custAccount && revAccount && currentChargesOnly > 0);
  const postedAtIso = new Date().toISOString();

  try {
    const batch = writeBatch(db);
    const invDoc: Record<string, unknown> = {
      invoiceNumber: invNum,
      customerId: payload.customerId,
      customerName: payload.customerName,
      billingMode: resolvedBillingMode,
      issueDate: payload.issueDate,
      dueDate: payload.dueDate,
      lineItems: cleanLines,
      includePreviousBalance: payload.includePreviousBalance,
      previousBalanceAmount: prevBal,
      discountType: payload.discountType,
      discountValue: Number(payload.discountValue) || 0,
      discountAmount,
      taxRate,
      taxAmount,
      subtotal,
      totalAmount,
      paidAmount: 0,
      balanceDue: totalAmount,
      status: shouldPost ? (payload.status && payload.status !== 'Draft' ? payload.status : 'Sent') : 'Draft',
      isPosted: shouldPost,
      ...(shouldPost ? { postedAt: postedAtIso } : {}),
      ...(willPostGl ? { postedJournalEntryId: jeId } : {}),
      reminderCount: 0,
      ownerUid: uid,
      createdAt: now,
      updatedAt: now,
    };
    const bankAccountsClean = sanitizePaymentBankAccounts(payload.paymentBankAccounts);
    const showBanks = payload.showBankAccounts ?? bankAccountsClean.length > 0;
    invDoc.showBankAccounts = showBanks;
    if (bankAccountsClean.length > 0) invDoc.paymentBankAccounts = bankAccountsClean;
    if (payload.projectId) invDoc.projectId = payload.projectId;
    if (payload.agreementDescription) invDoc.agreementDescription = payload.agreementDescription.trim();
    if (payload.termsAndConditions) invDoc.termsAndConditions = payload.termsAndConditions.trim();
    if (payload.notes) invDoc.notes = payload.notes.trim();

    batch.set(doc(db, 'invoices', id), invDoc);

    if (payload.milestoneId) {
      batch.update(doc(db, 'milestones', payload.milestoneId), {
        status: 'Billed',
        invoiceId: id,
        updatedAt: now,
      });
    }

    if (willPostGl && custAccount && revAccount) {
      batch.set(doc(db, 'journalEntries', jeId), {
        entryNumber: `JE-INV-${Date.now().toString().slice(-5)}`,
        entryDate: payload.issueDate,
        description: `Service Invoice Posted — ${payload.customerName} (${invNum})`,
        referenceType: 'ServiceInvoice',
        referenceId: id,
        lines: [
          {
            accountId: custAccount.id,
            accountCode: custAccount.code,
            accountName: custAccount.name,
            debit: currentChargesOnly,
            credit: 0,
            memo: invNum,
          },
          {
            accountId: revAccount.id,
            accountCode: revAccount.code,
            accountName: revAccount.name,
            debit: 0,
            credit: currentChargesOnly,
            memo: 'Billed services revenue',
          },
        ],
        totalDebit: currentChargesOnly,
        totalCredit: currentChargesOnly,
        status: 'Posted',
        ownerUid: uid,
        createdAt: now,
      });
      batch.update(doc(db, 'accounts', custAccount.id), {
        balance: increment(currentChargesOnly),
        updatedAt: now,
      });
      batch.update(doc(db, 'accounts', revAccount.id), {
        balance: increment(currentChargesOnly),
        updatedAt: now,
      });
    }

    await batch.commit();
    return invNum;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `invoices/${id}`);
  }
}

export async function updateServiceInvoice(
  uid: string,
  invoiceId: string,
  existingInvoice: Invoice,
  payload: {
    invoiceNumber?: string;
    customerId: string;
    customerName: string;
    projectId?: string;
    billingMode?: InvoiceBillingMode;
    issueDate: string;
    dueDate: string;
    lineItems: InvoiceLineItem[];
    includePreviousBalance: boolean;
    previousBalanceAmount: number;
    discountType: 'Percentage' | 'Fixed';
    discountValue: number;
    taxRate: number;
    showBankAccounts?: boolean;
    paymentBankAccounts?: InvoiceBankAccountInfo[];
    agreementDescription?: string;
    termsAndConditions?: string;
    notes?: string;
  },
  accounts: Account[],
  postToLedger = false
): Promise<string> {
  if (isInvoicePosted(existingInvoice)) {
    throw new Error('Posted invoices cannot be edited directly. Un-post the invoice first before making changes.');
  }

  const now = serverTimestamp();
  const invNum = payload.invoiceNumber?.trim() || existingInvoice.invoiceNumber;
  const cleanLines = sanitizeInvoiceLineItems(payload.lineItems);
  const resolvedBillingMode = resolveInvoiceBillingMode(payload.billingMode, cleanLines);

  const subtotal = Number(cleanLines.reduce((s, li) => s + li.total, 0).toFixed(2));
  const discountAmount =
    payload.discountType === 'Percentage'
      ? Number(((subtotal * Math.min(100, Math.max(0, payload.discountValue))) / 100).toFixed(2))
      : Number(Math.min(subtotal, Math.max(0, payload.discountValue)).toFixed(2));
  const discounted = Math.max(0, subtotal - discountAmount);
  const taxRate = Math.min(100, Math.max(0, Number(payload.taxRate) || 0));
  const taxAmount = Number(((discounted * taxRate) / 100).toFixed(2));
  const prevBal = payload.includePreviousBalance ? Math.max(0, Number(payload.previousBalanceAmount) || 0) : 0;
  const totalAmount = Number((discounted + taxAmount + prevBal).toFixed(2));
  const currentChargesOnly = Number((discounted + taxAmount).toFixed(2));
  const balanceDue = Number(Math.max(0, totalAmount - (existingInvoice.paidAmount || 0)).toFixed(2));

  const custAccount = accounts.find((a) => a.id === payload.customerId) || accounts.find((a) => a.subType === 'Customer');
  const isSubscriptionInv = Boolean(existingInvoice.subscriptionId);
  const revAccount =
    (isSubscriptionInv ? accounts.find((a) => a.code === '04-001-0002') : undefined) ||
    accounts.find((a) => a.code === '04-001-0001') ||
    accounts.find((a) => a.accountType === 'Revenue' && a.level === 3);

  const jeId = genId('je');
  const willPostGl = Boolean(postToLedger && custAccount && revAccount && currentChargesOnly > 0);
  const postedAtIso = new Date().toISOString();

  const bankAccountsClean = sanitizePaymentBankAccounts(payload.paymentBankAccounts);
  const showBanks = payload.showBankAccounts ?? bankAccountsClean.length > 0;

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'invoices', invoiceId), {
      invoiceNumber: invNum,
      customerId: payload.customerId,
      customerName: payload.customerName,
      projectId: payload.projectId ? payload.projectId : deleteField(),
      billingMode: resolvedBillingMode,
      issueDate: payload.issueDate,
      dueDate: payload.dueDate,
      lineItems: cleanLines,
      includePreviousBalance: payload.includePreviousBalance,
      previousBalanceAmount: prevBal,
      discountType: payload.discountType,
      discountValue: Number(payload.discountValue) || 0,
      discountAmount,
      taxRate,
      taxAmount,
      subtotal,
      totalAmount,
      balanceDue,
      showBankAccounts: showBanks,
      paymentBankAccounts: bankAccountsClean.length > 0 ? bankAccountsClean : deleteField(),
      agreementDescription: payload.agreementDescription?.trim() ? payload.agreementDescription.trim() : deleteField(),
      termsAndConditions: payload.termsAndConditions?.trim() ? payload.termsAndConditions.trim() : deleteField(),
      notes: payload.notes?.trim() ? payload.notes.trim() : deleteField(),
      status: postToLedger ? 'Sent' : 'Draft',
      isPosted: postToLedger,
      ...(postToLedger ? { postedAt: postedAtIso } : { postedAt: deleteField() }),
      ...(willPostGl ? { postedJournalEntryId: jeId } : { postedJournalEntryId: deleteField() }),
      updatedAt: now,
    });

    if (willPostGl && custAccount && revAccount) {
      batch.set(doc(db, 'journalEntries', jeId), {
        entryNumber: `${isSubscriptionInv ? 'JE-SUB-' : 'JE-INV-'}${Date.now().toString().slice(-5)}`,
        entryDate: payload.issueDate,
        description: `${isSubscriptionInv ? 'Subscription Renewal Posted' : 'Service Invoice Posted'} — ${payload.customerName} (${invNum})`,
        referenceType: isSubscriptionInv ? 'Subscription' : 'ServiceInvoice',
        referenceId: invoiceId,
        lines: [
          {
            accountId: custAccount.id,
            accountCode: custAccount.code,
            accountName: custAccount.name,
            debit: currentChargesOnly,
            credit: 0,
            memo: invNum,
          },
          {
            accountId: revAccount.id,
            accountCode: revAccount.code,
            accountName: revAccount.name,
            debit: 0,
            credit: currentChargesOnly,
            memo: 'Billed services revenue',
          },
        ],
        totalDebit: currentChargesOnly,
        totalCredit: currentChargesOnly,
        status: 'Posted',
        ownerUid: uid,
        createdAt: now,
      });
      batch.update(doc(db, 'accounts', custAccount.id), {
        balance: increment(currentChargesOnly),
        updatedAt: now,
      });
      batch.update(doc(db, 'accounts', revAccount.id), {
        balance: increment(currentChargesOnly),
        updatedAt: now,
      });
    }

    await batch.commit();
    return invNum;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `invoices/${invoiceId}`);
  }
}

export async function postServiceInvoiceToLedger(
  uid: string,
  invoice: Invoice,
  accounts: Account[],
  journalEntries: JournalEntry[]
): Promise<string> {
  if (isInvoicePosted(invoice, journalEntries)) {
    throw new Error(`Invoice ${invoice.invoiceNumber} is already posted to the ledger.`);
  }

  const now = serverTimestamp();
  const postedAtIso = new Date().toISOString();
  const jeId = genId('je');
  const isSubscriptionInv = Boolean(invoice.subscriptionId);
  const jeNumber = `${isSubscriptionInv ? 'JE-SUB-' : 'JE-INV-'}${Date.now().toString().slice(-5)}`;
  const discounted = Math.max(0, (Number(invoice.subtotal) || 0) - (Number(invoice.discountAmount) || 0));
  const currentChargesOnly = Number((discounted + (Number(invoice.taxAmount) || 0)).toFixed(2));

  const custAccount = accounts.find((a) => a.id === invoice.customerId) || accounts.find((a) => a.subType === 'Customer');
  const revAccount =
    (isSubscriptionInv ? accounts.find((a) => a.code === '04-001-0002') : undefined) ||
    accounts.find((a) => a.code === '04-001-0001') ||
    accounts.find((a) => a.accountType === 'Revenue' && a.level === 3);

  const willPostGl = Boolean(custAccount && revAccount && currentChargesOnly > 0);
  const nextStatus: Invoice['status'] =
    invoice.paidAmount > 0 ? (invoice.balanceDue <= 0.01 ? 'Paid' : 'Partial') : 'Sent';

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'invoices', invoice.id), {
      status: nextStatus,
      isPosted: true,
      postedAt: postedAtIso,
      ...(willPostGl ? { postedJournalEntryId: jeId } : {}),
      updatedAt: now,
    });

    if (willPostGl && custAccount && revAccount) {
      batch.set(doc(db, 'journalEntries', jeId), {
        entryNumber: jeNumber,
        entryDate: invoice.issueDate,
        description: `${isSubscriptionInv ? 'Subscription Renewal Posted' : 'Service Invoice Posted'} — ${invoice.customerName} (${invoice.invoiceNumber})`,
        referenceType: isSubscriptionInv ? 'Subscription' : 'ServiceInvoice',
        referenceId: invoice.id,
        lines: [
          {
            accountId: custAccount.id,
            accountCode: custAccount.code,
            accountName: custAccount.name,
            debit: currentChargesOnly,
            credit: 0,
            memo: invoice.invoiceNumber,
          },
          {
            accountId: revAccount.id,
            accountCode: revAccount.code,
            accountName: revAccount.name,
            debit: 0,
            credit: currentChargesOnly,
            memo: 'Billed services revenue',
          },
        ],
        totalDebit: currentChargesOnly,
        totalCredit: currentChargesOnly,
        status: 'Posted',
        ownerUid: uid,
        createdAt: now,
      });
      batch.update(doc(db, 'accounts', custAccount.id), {
        balance: increment(currentChargesOnly),
        updatedAt: now,
      });
      batch.update(doc(db, 'accounts', revAccount.id), {
        balance: increment(currentChargesOnly),
        updatedAt: now,
      });
    }

    await batch.commit();
    return jeNumber;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `invoices/${invoice.id}`);
  }
}

export async function recordInvoicePayment(
  uid: string,
  invoice: Invoice,
  customer: Customer | undefined,
  depositAccount: Account,
  accounts: Account[],
  amount: number,
  paymentDate: string,
  method: 'Bank Transfer' | 'Cash' | 'Card' | 'Wire' | 'Check',
  reference: string
): Promise<void> {
  const pmtId = genId('pmt');
  const jeId = genId('je');
  const now = serverTimestamp();

  const payAmt = Math.min(invoice.balanceDue, Math.max(0.01, Number(amount)));
  const newPaid = Number((invoice.paidAmount + payAmt).toFixed(2));
  const newBalanceDue = Number(Math.max(0, invoice.totalAmount - newPaid).toFixed(2));
  const newStatus: Invoice['status'] = newBalanceDue <= 0.01 ? 'Paid' : 'Partial';

  const custAccount = accounts.find((a) => a.id === invoice.customerId);

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'payments', pmtId), {
      invoiceId: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
      customerId: invoice.customerId,
      customerName: invoice.customerName,
      accountId: depositAccount.id,
      accountName: depositAccount.name,
      amount: payAmt,
      paymentDate,
      method,
      ...(reference ? { reference: reference.trim() } : {}),
      ownerUid: uid,
      createdAt: now,
    });

    batch.update(doc(db, 'invoices', invoice.id), {
      paidAmount: newPaid,
      balanceDue: newBalanceDue,
      status: newStatus,
      updatedAt: now,
    });

    if (custAccount) {
      const updatedSpent = Number(((customer?.totalSpent || custAccount.totalSpent || 0) + payAmt).toFixed(2));
      const newTier = computeLoyaltyTier(updatedSpent);
      batch.update(doc(db, 'accounts', custAccount.id), {
        balance: increment(-payAmt),
        totalSpent: updatedSpent,
        loyaltyTier: newTier,
        loyaltyPoints: Math.round(updatedSpent / 100),
        updatedAt: now,
      });

      batch.set(doc(db, 'journalEntries', jeId), {
        entryNumber: `JE-PMT-${Date.now().toString().slice(-5)}`,
        entryDate: paymentDate,
        description: `Payment Received — ${invoice.customerName} (${invoice.invoiceNumber})`,
        referenceType: 'InvoicePayment',
        referenceId: pmtId,
        lines: [
          {
            accountId: depositAccount.id,
            accountCode: depositAccount.code,
            accountName: depositAccount.name,
            debit: payAmt,
            credit: 0,
            memo: `${method} ${reference || ''}`.trim(),
          },
          {
            accountId: custAccount.id,
            accountCode: custAccount.code,
            accountName: custAccount.name,
            debit: 0,
            credit: payAmt,
            memo: `Settle ${invoice.invoiceNumber}`,
          },
        ],
        totalDebit: payAmt,
        totalCredit: payAmt,
        status: 'Posted',
        ownerUid: uid,
        createdAt: now,
      });
      batch.update(doc(db, 'accounts', depositAccount.id), {
        balance: increment(payAmt),
        updatedAt: now,
      });
    }

    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `payments/${pmtId}`);
  }
}

export async function sendPaymentReminder(
  uid: string,
  invoice: Invoice,
  customer: Customer | undefined,
  triggerType: 'Automated Schedule' | 'Manual Dispatch'
): Promise<void> {
  const logId = genId('rem');
  const now = serverTimestamp();
  const sentAtIso = new Date().toISOString();
  const recipient = customer?.email || 'billing@client-account.pk';
  const contact = customer?.contactPerson || invoice.customerName;

  const subject = `Payment Reminder: ${invoice.invoiceNumber} — PKR ${invoice.balanceDue.toLocaleString('en-PK', { minimumFractionDigits: 2 })} Due`;
  const bodyPreview = `Dear ${contact}, this is a courtesy reminder regarding Invoice ${invoice.invoiceNumber} (Due: ${invoice.dueDate}). Outstanding balance: PKR ${invoice.balanceDue.toFixed(2)}.`;

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'reminderLogs', logId), {
      invoiceId: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
      customerId: invoice.customerId,
      customerName: invoice.customerName,
      recipientEmail: recipient,
      subject,
      bodyPreview,
      triggerType,
      sentAt: sentAtIso,
      status: 'Dispatched',
      ownerUid: uid,
      createdAt: now,
    });

    batch.update(doc(db, 'invoices', invoice.id), {
      lastReminderSentAt: sentAtIso,
      reminderCount: increment(1),
      updatedAt: now,
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `reminderLogs/${logId}`);
  }
}

// ==========================================
// JOURNAL ENTRIES
// ==========================================
export async function postJournalEntry(
  uid: string,
  payload: {
    entryNumber?: string;
    entryDate: string;
    description: string;
    referenceType:
      | 'Manual'
      | 'InvoicePayment'
      | 'CashVoucher'
      | 'BankTransfer'
      | 'Payroll'
      | 'LoanDisbursement'
      | 'Subscription';
    referenceId?: string;
    lines: JournalLine[];
  },
  accounts: Account[]
): Promise<string> {
  const totalDebit = Number(payload.lines.reduce((s, l) => s + (Number(l.debit) || 0), 0).toFixed(2));
  const totalCredit = Number(payload.lines.reduce((s, l) => s + (Number(l.credit) || 0), 0).toFixed(2));

  if (totalDebit <= 0 || Math.abs(totalDebit - totalCredit) > 0.01) {
    throw new Error('Journal entry must be balanced: Total Debits must equal Total Credits and be > 0.');
  }

  const id = genId('je');
  const entryNumber =
    payload.entryNumber?.trim() ||
    `JE-${new Date().getFullYear()}-${Math.floor(100 + Math.random() * 899)}`;
  const now = serverTimestamp();

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'journalEntries', id), {
      entryNumber,
      entryDate: payload.entryDate,
      description: payload.description.trim(),
      referenceType: payload.referenceType,
      ...(payload.referenceId ? { referenceId: payload.referenceId } : {}),
      lines: payload.lines.slice(0, 30),
      totalDebit,
      totalCredit,
      status: 'Posted',
      ownerUid: uid,
      createdAt: now,
    });

    for (const line of payload.lines) {
      const acct = accounts.find((a) => a.id === line.accountId);
      if (!acct) continue;
      const delta =
        acct.normalBalance === 'Debit'
          ? (Number(line.debit) || 0) - (Number(line.credit) || 0)
          : (Number(line.credit) || 0) - (Number(line.debit) || 0);
      if (delta !== 0) {
        batch.update(doc(db, 'accounts', acct.id), {
          balance: increment(delta),
          updatedAt: now,
        });
      }
    }

    await batch.commit();
    return entryNumber;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `journalEntries/${id}`);
  }
}

export async function saveCashBankVoucherBatch(
  uid: string,
  vouchers: Array<{
    entryNumber: string;
    entryDate: string;
    description: string;
    referenceType: 'CashVoucher' | 'BankTransfer';
    lines: JournalLine[];
  }>,
  accounts: Account[]
): Promise<number> {
  if (vouchers.length === 0) return 0;
  const now = serverTimestamp();
  const accountDeltas: Record<string, number> = {};

  try {
    const batch = writeBatch(db);
    let posted = 0;

    for (const v of vouchers) {
      const totalDebit = Number(v.lines.reduce((s, l) => s + (Number(l.debit) || 0), 0).toFixed(2));
      const totalCredit = Number(v.lines.reduce((s, l) => s + (Number(l.credit) || 0), 0).toFixed(2));
      if (totalDebit <= 0 || Math.abs(totalDebit - totalCredit) > 0.01) continue;

      const id = genId('je');
      batch.set(doc(db, 'journalEntries', id), {
        entryNumber: v.entryNumber.trim() || `CB-${Date.now().toString().slice(-6)}`,
        entryDate: v.entryDate,
        description: v.description.trim() || 'Cash / Bank Book Voucher',
        referenceType: v.referenceType,
        lines: v.lines.slice(0, 30),
        totalDebit,
        totalCredit,
        status: 'Posted',
        ownerUid: uid,
        createdAt: now,
      });

      for (const line of v.lines) {
        const acct = accounts.find((a) => a.id === line.accountId);
        if (!acct) continue;
        const delta =
          acct.normalBalance === 'Debit'
            ? (Number(line.debit) || 0) - (Number(line.credit) || 0)
            : (Number(line.credit) || 0) - (Number(line.debit) || 0);
        if (delta !== 0) {
          accountDeltas[acct.id] = (accountDeltas[acct.id] || 0) + delta;
        }
      }
      posted++;
    }

    for (const [acctId, delta] of Object.entries(accountDeltas)) {
      if (Math.abs(delta) > 0.001) {
        batch.update(doc(db, 'accounts', acctId), {
          balance: increment(Number(delta.toFixed(2))),
          updatedAt: now,
        });
      }
    }

    if (posted > 0) {
      await batch.commit();
    }
    return posted;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'journalEntries');
  }
}

function applyJournalReversalToBatch(
  batch: ReturnType<typeof writeBatch>,
  entry: JournalEntry,
  accounts: Account[],
  canHardDelete: boolean,
  now: ReturnType<typeof serverTimestamp>
): void {
  if (entry.status !== 'Reversed') {
    for (const line of entry.lines) {
      const acct = accounts.find((a) => a.id === line.accountId);
      if (!acct) continue;
      const origDelta =
        acct.normalBalance === 'Debit'
          ? (Number(line.debit) || 0) - (Number(line.credit) || 0)
          : (Number(line.credit) || 0) - (Number(line.debit) || 0);
      if (origDelta !== 0) {
        batch.update(doc(db, 'accounts', acct.id), {
          balance: increment(-origDelta),
          updatedAt: now,
        });
      }
    }
  }

  if (canHardDelete) {
    batch.delete(doc(db, 'journalEntries', entry.id));
  } else {
    batch.update(doc(db, 'journalEntries', entry.id), {
      status: 'Reversed',
    });
  }
}

export async function reverseOrDeleteJournalEntry(
  entry: JournalEntry,
  accounts: Account[],
  canHardDelete: boolean
): Promise<void> {
  const now = serverTimestamp();
  try {
    const batch = writeBatch(db);
    applyJournalReversalToBatch(batch, entry, accounts, canHardDelete, now);
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, canHardDelete ? OperationType.DELETE : OperationType.UPDATE, `journalEntries/${entry.id}`);
  }
}

// ==========================================
// CENTRALIZED UN-POST ACTIONS (ALL FORMS)
// ==========================================
export async function unpostServiceInvoice(
  invoice: Invoice,
  journalEntries: JournalEntry[],
  accounts: Account[],
  canHardDelete: boolean
): Promise<void> {
  if ((Number(invoice.paidAmount) || 0) > 0.01) {
    throw new Error(
      `Invoice ${invoice.invoiceNumber} has recorded payment(s) of PKR ${invoice.paidAmount.toLocaleString()}. Un-post the payment first.`
    );
  }

  const now = serverTimestamp();
  const linkedJournals = journalEntries.filter(
    (je) =>
      je.status === 'Posted' &&
      (je.id === invoice.postedJournalEntryId ||
        (je.referenceId === invoice.id &&
          (je.referenceType === 'ServiceInvoice' ||
            je.referenceType === 'Subscription' ||
            je.referenceType === 'Manual')))
  );

  try {
    const batch = writeBatch(db);
    for (const je of linkedJournals) {
      applyJournalReversalToBatch(batch, je, accounts, canHardDelete, now);
    }

    batch.update(doc(db, 'invoices', invoice.id), {
      status: 'Draft',
      isPosted: false,
      postedJournalEntryId: deleteField(),
      postedAt: deleteField(),
      updatedAt: now,
    });

    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `invoices/${invoice.id}`);
  }
}

export async function unpostInvoicePayment(
  payment: Payment,
  invoices: Invoice[],
  journalEntries: JournalEntry[],
  accounts: Account[],
  canHardDelete: boolean
): Promise<void> {
  const now = serverTimestamp();
  const linkedJe = journalEntries.find(
    (je) => je.status === 'Posted' && je.referenceType === 'InvoicePayment' && je.referenceId === payment.id
  );
  const linkedInvoice = invoices.find((i) => i.id === payment.invoiceId);
  const custAccount = accounts.find((a) => a.id === payment.customerId);
  const depositAccount = accounts.find((a) => a.id === payment.accountId);

  try {
    const batch = writeBatch(db);
    if (linkedJe) {
      applyJournalReversalToBatch(batch, linkedJe, accounts, canHardDelete, now);
    } else {
      if (depositAccount) {
        batch.update(doc(db, 'accounts', depositAccount.id), {
          balance: increment(-payment.amount),
          updatedAt: now,
        });
      }
      if (custAccount) {
        batch.update(doc(db, 'accounts', custAccount.id), {
          balance: increment(payment.amount),
          updatedAt: now,
        });
      }
    }

    if (custAccount) {
      const nextSpent = Number(Math.max(0, (custAccount.totalSpent || 0) - payment.amount).toFixed(2));
      batch.update(doc(db, 'accounts', custAccount.id), {
        totalSpent: nextSpent,
        loyaltyTier: computeLoyaltyTier(nextSpent),
        loyaltyPoints: Math.round(nextSpent / 100),
        updatedAt: now,
      });
    }

    if (linkedInvoice) {
      const nextPaid = Number(Math.max(0, (linkedInvoice.paidAmount || 0) - payment.amount).toFixed(2));
      const nextDue = Number(Math.max(0, linkedInvoice.totalAmount - nextPaid).toFixed(2));
      const nextStatus: Invoice['status'] = nextPaid > 0.01 ? 'Partial' : 'Sent';
      batch.update(doc(db, 'invoices', linkedInvoice.id), {
        paidAmount: nextPaid,
        balanceDue: nextDue,
        status: nextStatus,
        updatedAt: now,
      });
    }

    batch.delete(doc(db, 'payments', payment.id));
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `payments/${payment.id}`);
  }
}

export async function unpostPayrollRun(
  payroll: PayrollRun,
  journalEntries: JournalEntry[],
  accounts: Account[],
  loans: EmployeeLoan[],
  canHardDelete: boolean
): Promise<void> {
  const now = serverTimestamp();
  const linkedJe = journalEntries.find(
    (je) => je.status === 'Posted' && je.referenceType === 'Payroll' && je.referenceId === payroll.id
  );

  try {
    const batch = writeBatch(db);
    if (linkedJe) {
      applyJournalReversalToBatch(batch, linkedJe, accounts, canHardDelete, now);
    }

    if (payroll.loanId && payroll.loanDeduction > 0) {
      const loan = loans.find((l) => l.id === payroll.loanId);
      if (loan) {
        const nextRem = Number(
          Math.min(loan.principalAmount, (loan.remainingBalance || 0) + payroll.loanDeduction).toFixed(2)
        );
        batch.update(doc(db, 'employeeLoans', loan.id), {
          remainingBalance: nextRem,
          status: 'Active',
          updatedAt: now,
        });
      }
    }

    batch.update(doc(db, 'payrolls', payroll.id), {
      status: 'Draft',
      paidAccountId: deleteField(),
      paidAt: deleteField(),
      updatedAt: now,
    });

    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `payrolls/${payroll.id}`);
  }
}

export async function unpostEmployeeLoan(
  loan: EmployeeLoan,
  payrolls: PayrollRun[],
  journalEntries: JournalEntry[],
  accounts: Account[],
  canHardDelete: boolean
): Promise<void> {
  const blockingPayroll = payrolls.find((p) => p.loanId === loan.id && p.status === 'Paid');
  if (blockingPayroll) {
    throw new Error(
      `Loan for ${loan.employeeName} was deducted on Paid Payroll (${blockingPayroll.period}). Un-post that Payroll run first.`
    );
  }

  const now = serverTimestamp();
  const linkedJe = journalEntries.find(
    (je) => je.status === 'Posted' && je.referenceType === 'LoanDisbursement' && je.referenceId === loan.id
  );

  try {
    const batch = writeBatch(db);
    if (linkedJe) {
      applyJournalReversalToBatch(batch, linkedJe, accounts, canHardDelete, now);
    }
    batch.delete(doc(db, 'employeeLoans', loan.id));
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `employeeLoans/${loan.id}`);
  }
}

// ==========================================
// HR, BIOMETRIC ATTENDANCE, LOANS & PAYROLL
// ==========================================
export function resolveLinkedEmployeeEmail(emp: {
  email?: string;
  mobileLoginEmail?: string;
  mobileUsername?: string;
}): string {
  const mobileEmail = (emp.mobileLoginEmail || '').trim().toLowerCase();
  const baseEmail = (emp.email || '').trim().toLowerCase();
  const internalSuffix = `@${APP_AUTH_DOMAIN}`;
  if (mobileEmail && mobileEmail.includes('@') && !mobileEmail.endsWith(internalSuffix)) {
    return mobileEmail;
  }
  if (baseEmail && baseEmail.includes('@') && !baseEmail.endsWith(internalSuffix)) {
    return baseEmail;
  }
  if (mobileEmail) return mobileEmail;
  if (baseEmail) return baseEmail;
  return resolveAppLoginEmail(emp.mobileUsername || '');
}

function resolveEmployeeRecordWriteEmail(emp: {
  email?: string;
  mobileLoginEmail?: string;
  mobileUsername?: string;
}): string {
  const authEmail = (auth.currentUser?.email || '').trim().toLowerCase();
  const mobileEmail = (emp.mobileLoginEmail || '').trim().toLowerCase();
  const baseEmail = (emp.email || '').trim().toLowerCase();
  const appLoginEmail = resolveAppLoginEmail(emp.mobileUsername || '');
  if (authEmail && (authEmail === mobileEmail || authEmail === baseEmail || authEmail === appLoginEmail)) {
    return authEmail;
  }
  return resolveLinkedEmployeeEmail(emp);
}

export async function createEmployee(
  uid: string,
  payload: Omit<Employee, 'id' | 'ownerUid' | 'createdAt' | 'updatedAt'>
): Promise<string> {
  const id = genId('emp');
  const now = serverTimestamp();
  const normalizedBaseEmail = (payload.email || '').trim().toLowerCase();
  const normalizedMobileEmail = resolveLinkedEmployeeEmail({
    email: normalizedBaseEmail,
    mobileLoginEmail: payload.mobileLoginEmail,
    mobileUsername: payload.mobileUsername,
  });
  const rawUsername = payload.mobileUsername || payload.mobileLoginEmail || normalizedBaseEmail || '';
  const normalizedMobileUsername = normalizeAppUsername(formatDisplayUsername(rawUsername));
  const data: Record<string, unknown> = {
    empCode: payload.empCode.trim(),
    fullName: payload.fullName.trim(),
    email: normalizedBaseEmail,
    department: payload.department.trim(),
    designation: payload.designation.trim(),
    baseSalary: Number(payload.baseSalary) || 0,
    hourlyRate: Number(payload.hourlyRate) || 0,
    biometricDeviceId: payload.biometricDeviceId.trim(),
    status: payload.status || 'Active',
    ownerUid: uid,
    createdAt: now,
    updatedAt: now,
  };
  if (payload.phone) data.phone = payload.phone.trim();
  if (payload.joinDate) data.joinDate = payload.joinDate;
  if (payload.bankAccount) data.bankAccount = payload.bankAccount.trim();
  if (payload.salaryAccountId?.trim()) data.salaryAccountId = payload.salaryAccountId.trim().slice(0, 128);
  if (payload.avatarUrl) data.avatarUrl = payload.avatarUrl;
  if (payload.bloodGroup) data.bloodGroup = payload.bloodGroup.trim().slice(0, 16);
  if (payload.shiftStart) data.shiftStart = payload.shiftStart.trim().slice(0, 10);
  if (payload.shiftEnd) data.shiftEnd = payload.shiftEnd.trim().slice(0, 10);
  if (payload.assignedLocationName) data.assignedLocationName = payload.assignedLocationName.trim().slice(0, 100);
  if (typeof payload.mobileLoginEnabled === 'boolean') data.mobileLoginEnabled = payload.mobileLoginEnabled;
  if (normalizedMobileUsername) data.mobileUsername = normalizedMobileUsername.slice(0, 64);
  if (normalizedMobileEmail) data.mobileLoginEmail = normalizedMobileEmail.slice(0, 180);
  if (payload.mobileAuthUid) data.mobileAuthUid = payload.mobileAuthUid.trim().slice(0, 128);
  if (payload.mobilePin) data.mobilePin = payload.mobilePin.trim().slice(0, 12);

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'employees', id), data);
    await batch.commit();
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `employees/${id}`);
  }
}

export async function updateEmployee(
  id: string,
  payload: {
    empCode: string;
    fullName: string;
    email: string;
    phone?: string;
    department: string;
    designation: string;
    joinDate?: string;
    baseSalary: number;
    hourlyRate: number;
    bankAccount?: string;
    salaryAccountId?: string;
    biometricDeviceId: string;
    bloodGroup?: string;
    shiftStart?: string;
    shiftEnd?: string;
    assignedLocationName?: string;
    mobileLoginEnabled?: boolean;
    mobileUsername?: string;
    mobileLoginEmail?: string;
    mobileAuthUid?: string;
    mobilePin?: string;
    status: Employee['status'];
  }
): Promise<void> {
  const normalizedBaseEmail = (payload.email || '').trim().toLowerCase().slice(0, 180);
  const normalizedMobileEmail = resolveLinkedEmployeeEmail({
    email: normalizedBaseEmail,
    mobileLoginEmail: payload.mobileLoginEmail,
    mobileUsername: payload.mobileUsername,
  });
  const rawUsername = payload.mobileUsername || payload.mobileLoginEmail || normalizedBaseEmail || '';
  const normalizedMobileUsername = normalizeAppUsername(formatDisplayUsername(rawUsername));
  const data: Record<string, unknown> = {
    empCode: payload.empCode.trim().slice(0, 32),
    fullName: payload.fullName.trim().slice(0, 120),
    email: normalizedBaseEmail,
    phone: payload.phone?.trim() ? payload.phone.trim().slice(0, 32) : deleteField(),
    department: payload.department.trim().slice(0, 80),
    designation: payload.designation.trim().slice(0, 80),
    joinDate: payload.joinDate?.trim() ? payload.joinDate.trim().slice(0, 20) : deleteField(),
    baseSalary: Math.max(0, Number(payload.baseSalary) || 0),
    hourlyRate: Math.max(0, Number(payload.hourlyRate) || 0),
    bankAccount: payload.bankAccount?.trim() ? payload.bankAccount.trim().slice(0, 80) : deleteField(),
    salaryAccountId: payload.salaryAccountId?.trim() ? payload.salaryAccountId.trim().slice(0, 128) : deleteField(),
    biometricDeviceId: payload.biometricDeviceId.trim().slice(0, 64),
    bloodGroup: payload.bloodGroup?.trim() ? payload.bloodGroup.trim().slice(0, 16) : deleteField(),
    shiftStart: payload.shiftStart?.trim() ? payload.shiftStart.trim().slice(0, 10) : deleteField(),
    shiftEnd: payload.shiftEnd?.trim() ? payload.shiftEnd.trim().slice(0, 10) : deleteField(),
    assignedLocationName: payload.assignedLocationName?.trim()
      ? payload.assignedLocationName.trim().slice(0, 100)
      : deleteField(),
    mobileLoginEnabled: Boolean(payload.mobileLoginEnabled),
    mobileUsername: normalizedMobileUsername ? normalizedMobileUsername.slice(0, 64) : deleteField(),
    mobileLoginEmail: normalizedMobileEmail ? normalizedMobileEmail.slice(0, 180) : deleteField(),
    ...(payload.mobileAuthUid ? { mobileAuthUid: payload.mobileAuthUid.trim().slice(0, 128) } : {}),
    mobilePin: payload.mobilePin?.trim() ? payload.mobilePin.trim().slice(0, 12) : deleteField(),
    status: payload.status,
    updatedAt: serverTimestamp(),
  };

  try {
    await updateDoc(doc(db, 'employees', id), data);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `employees/${id}`);
  }
}

export async function syncEmployeeEmailAcrossRecords(
  mobileEmail: string,
  ids: {
    attendanceIds?: string[];
    loanIds?: string[];
    payrollIds?: string[];
    leaveAssignmentIds?: string[];
    employeeLeaveIds?: string[];
    claimIds?: string[];
  }
): Promise<void> {
  const emailLower = mobileEmail.trim().toLowerCase().slice(0, 180);
  if (!emailLower) return;
  const now = serverTimestamp();

  const pairs: Array<[string, string[]]> = [
    ['attendance', ids.attendanceIds || []],
    ['employeeLoans', ids.loanIds || []],
    ['payrolls', ids.payrollIds || []],
    ['leaveAssignments', ids.leaveAssignmentIds || []],
    ['employeeLeaves', ids.employeeLeaveIds || []],
    ['employeeClaims', ids.claimIds || []],
  ];

  let batch = writeBatch(db);
  let ops = 0;
  try {
    for (const [col, docIds] of pairs) {
      for (const docId of docIds) {
        const updatePayload: Record<string, unknown> = { employeeEmail: emailLower };
        if (col !== 'attendance') {
          updatePayload.updatedAt = now;
        }
        batch.update(doc(db, col, docId), updatePayload);
        ops++;
        if (ops >= 400) {
          await batch.commit();
          batch = writeBatch(db);
          ops = 0;
        }
      }
    }
    if (ops > 0) {
      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, 'employees/sync-email');
  }
}

export async function recordBiometricAttendance(
  uid: string,
  payload: Omit<AttendanceLog, 'id' | 'ownerUid' | 'createdAt'>
): Promise<string> {
  const id = genId('att');
  const now = serverTimestamp();
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'attendance', id), {
      employeeId: payload.employeeId,
      employeeName: payload.employeeName,
      ...(payload.employeeEmail ? { employeeEmail: payload.employeeEmail.trim().toLowerCase() } : {}),
      date: payload.date,
      ...(payload.checkIn ? { checkIn: payload.checkIn } : {}),
      ...(payload.checkOut ? { checkOut: payload.checkOut } : {}),
      biometricTerminal: payload.biometricTerminal,
      verificationMethod: payload.verificationMethod,
      hoursWorked: Number(payload.hoursWorked) || 0,
      overtimeHours: Number(payload.overtimeHours) || 0,
      status: payload.status,
      ownerUid: uid,
      createdAt: now,
    });
    await batch.commit();
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `attendance/${id}`);
  }
}

export async function issueEmployeeLoan(
  uid: string,
  payload: {
    employeeId: string;
    employeeName: string;
    employeeEmail?: string;
    loanType: EmployeeLoan['loanType'];
    principalAmount: number;
    monthlyInstallment: number;
    disbursedAccount: Account;
    loanAccount?: Account;
    issueDate: string;
    reason?: string;
  },
  accounts: Account[]
): Promise<string> {
  const loanId = genId('loan');
  const jeId = genId('je');
  const now = serverTimestamp();
  const advAccount =
    payload.loanAccount ||
    accounts.find((a) => a.code === '01-001-0004') ||
    accounts.find((a) => a.name.includes('Advance'));

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'employeeLoans', loanId), {
      employeeId: payload.employeeId,
      employeeName: payload.employeeName,
      ...(payload.employeeEmail ? { employeeEmail: payload.employeeEmail.trim().toLowerCase() } : {}),
      loanType: payload.loanType,
      principalAmount: Number(payload.principalAmount),
      monthlyInstallment: Number(payload.monthlyInstallment),
      remainingBalance: Number(payload.principalAmount),
      disbursedAccountId: payload.disbursedAccount.id,
      ...(advAccount ? { loanAccountId: advAccount.id } : {}),
      issueDate: payload.issueDate,
      ...(payload.reason ? { reason: payload.reason.trim() } : {}),
      status: 'Active',
      ownerUid: uid,
      createdAt: now,
      updatedAt: now,
    });

    if (advAccount) {
      batch.set(doc(db, 'journalEntries', jeId), {
        entryNumber: `JE-LN-${Date.now().toString().slice(-5)}`,
        entryDate: payload.issueDate,
        description: `${payload.loanType} Disbursed — ${payload.employeeName}`,
        referenceType: 'LoanDisbursement',
        referenceId: loanId,
        lines: [
          {
            accountId: advAccount.id,
            accountCode: advAccount.code,
            accountName: advAccount.name,
            debit: payload.principalAmount,
            credit: 0,
            memo: payload.loanType,
          },
          {
            accountId: payload.disbursedAccount.id,
            accountCode: payload.disbursedAccount.code,
            accountName: payload.disbursedAccount.name,
            debit: 0,
            credit: payload.principalAmount,
            memo: 'Disbursement',
          },
        ],
        totalDebit: payload.principalAmount,
        totalCredit: payload.principalAmount,
        status: 'Posted',
        ownerUid: uid,
        createdAt: now,
      });
      batch.update(doc(db, 'accounts', advAccount.id), {
        balance: increment(payload.principalAmount),
        updatedAt: now,
      });
      batch.update(doc(db, 'accounts', payload.disbursedAccount.id), {
        balance: increment(-payload.principalAmount),
        updatedAt: now,
      });
    }

    await batch.commit();
    return loanId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `employeeLoans/${loanId}`);
  }
}

export interface RegeneratePayrollResult {
  updated: number;
  created: number;
  skippedPaid: number;
  refreshedAttendanceCount: number;
}

function computeEmployeePayrollMetrics(
  emp: Employee,
  period: string,
  attendance: AttendanceLog[],
  loans: EmployeeLoan[]
) {
  const empAtt = attendance.filter((a) => a.employeeId === emp.id && a.date.startsWith(period));
  const overtimeHours = Number(empAtt.reduce((s, a) => s + (Number(a.overtimeHours) || 0), 0).toFixed(2));
  const absentDays = empAtt.filter((a) => a.status === 'Absent').length;
  const halfDays = empAtt.filter((a) => a.status === 'Half-Day').length;
  const effectiveAbsentUnits = absentDays + halfDays * 0.5;
  const baseSalary = Number(emp.baseSalary) || 0;
  const hourlyRate = Number(emp.hourlyRate) || 0;
  const overtimePay = Number((overtimeHours * hourlyRate * 1.5).toFixed(2));
  const absenceDeduction = Number(((baseSalary / 22) * effectiveAbsentUnits).toFixed(2));

  const activeLoan = loans.find(
    (l) => l.employeeId === emp.id && l.status === 'Active' && (Number(l.remainingBalance) || 0) > 0
  );
  const loanDeduction = activeLoan
    ? Number(Math.min(activeLoan.remainingBalance, activeLoan.monthlyInstallment).toFixed(2))
    : 0;

  const netPay = Number(Math.max(0, baseSalary + overtimePay - absenceDeduction - loanDeduction).toFixed(2));
  const empEmail = resolveLinkedEmployeeEmail(emp);

  return {
    baseSalary,
    overtimeHours,
    overtimePay,
    absenceDeduction,
    loanDeduction,
    activeLoan,
    netPay,
    empEmail,
    periodAttendanceLogs: empAtt.length,
  };
}

export async function generateMonthlyPayroll(
  uid: string,
  period: string,
  employees: Employee[],
  attendance: AttendanceLog[],
  loans: EmployeeLoan[],
  existingPayrolls: PayrollRun[]
): Promise<number> {
  const now = serverTimestamp();
  const batch = writeBatch(db);
  let count = 0;

  for (const emp of employees) {
    if (emp.status !== 'Active') continue;
    const alreadyExists = existingPayrolls.some((p) => p.period === period && p.employeeId === emp.id);
    if (alreadyExists) continue;

    const m = computeEmployeePayrollMetrics(emp, period, attendance, loans);
    const id = `pay_${period.replace(/[^0-9]/g, '')}_${emp.id}`;

    batch.set(doc(db, 'payrolls', id), {
      period,
      employeeId: emp.id,
      employeeName: emp.fullName,
      ...(m.empEmail ? { employeeEmail: m.empEmail } : {}),
      baseSalary: m.baseSalary,
      overtimeHours: m.overtimeHours,
      overtimePay: m.overtimePay,
      absenceDeduction: m.absenceDeduction,
      loanDeduction: m.loanDeduction,
      ...(m.activeLoan ? { loanId: m.activeLoan.id } : {}),
      netPay: m.netPay,
      ...(emp.salaryAccountId ? { salaryAccountId: emp.salaryAccountId } : {}),
      status: 'Draft',
      ownerUid: uid,
      createdAt: now,
      updatedAt: now,
    });
    count++;
  }

  if (count > 0) {
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'payrolls');
    }
  }
  return count;
}

export async function regenerateUnpostedPayroll(
  uid: string,
  isAdmin: boolean,
  period: string,
  targetPayrollId?: string
): Promise<RegeneratePayrollResult> {
  const scopeQuery = (colName: string) =>
    isAdmin ? collection(db, colName) : query(collection(db, colName), where('ownerUid', '==', uid));

  try {
    const [empSnap, attSnap, loanSnap, paySnap] = await Promise.all([
      getDocs(scopeQuery('employees')),
      getDocs(scopeQuery('attendance')),
      getDocs(scopeQuery('employeeLoans')),
      getDocs(scopeQuery('payrolls')),
    ]);

    const freshEmployees = empSnap.docs.map((d) => ({ id: d.id, ...d.data() } as Employee));
    const freshAttendance = attSnap.docs.map((d) => ({ id: d.id, ...d.data() } as AttendanceLog));
    const freshLoans = loanSnap.docs.map((d) => ({ id: d.id, ...d.data() } as EmployeeLoan));
    const freshPayrolls = paySnap.docs.map((d) => ({ id: d.id, ...d.data() } as PayrollRun));

    const refreshedAttendanceCount = freshAttendance.filter((a) => a.date?.startsWith(period)).length;
    const periodPayrolls = freshPayrolls.filter((p) =>
      targetPayrollId ? p.id === targetPayrollId : p.period === period
    );

    const now = serverTimestamp();
    const batch = writeBatch(db);
    let updated = 0;
    let created = 0;
    let skippedPaid = 0;

    for (const p of periodPayrolls) {
      if (p.status === 'Paid') {
        skippedPaid++;
        continue;
      }
      const emp = freshEmployees.find((e) => e.id === p.employeeId);
      if (!emp) continue;

      const m = computeEmployeePayrollMetrics(emp, p.period, freshAttendance, freshLoans);
      batch.update(doc(db, 'payrolls', p.id), {
        employeeName: emp.fullName,
        ...(m.empEmail ? { employeeEmail: m.empEmail } : { employeeEmail: deleteField() }),
        baseSalary: m.baseSalary,
        overtimeHours: m.overtimeHours,
        overtimePay: m.overtimePay,
        absenceDeduction: m.absenceDeduction,
        loanDeduction: m.loanDeduction,
        loanId: m.activeLoan ? m.activeLoan.id : deleteField(),
        netPay: m.netPay,
        salaryAccountId: emp.salaryAccountId ? emp.salaryAccountId : deleteField(),
        updatedAt: now,
      });
      updated++;
    }

    if (!targetPayrollId) {
      for (const emp of freshEmployees) {
        if (emp.status !== 'Active') continue;
        const alreadyExists = freshPayrolls.some((p) => p.period === period && p.employeeId === emp.id);
        if (alreadyExists) continue;

        const m = computeEmployeePayrollMetrics(emp, period, freshAttendance, freshLoans);
        const id = `pay_${period.replace(/[^0-9]/g, '')}_${emp.id}`;
        batch.set(doc(db, 'payrolls', id), {
          period,
          employeeId: emp.id,
          employeeName: emp.fullName,
          ...(m.empEmail ? { employeeEmail: m.empEmail } : {}),
          baseSalary: m.baseSalary,
          overtimeHours: m.overtimeHours,
          overtimePay: m.overtimePay,
          absenceDeduction: m.absenceDeduction,
          loanDeduction: m.loanDeduction,
          ...(m.activeLoan ? { loanId: m.activeLoan.id } : {}),
          netPay: m.netPay,
          ...(emp.salaryAccountId ? { salaryAccountId: emp.salaryAccountId } : {}),
          status: 'Draft',
          ownerUid: uid,
          createdAt: now,
          updatedAt: now,
        });
        created++;
      }
    }

    if (updated > 0 || created > 0) {
      await batch.commit();
    }

    return { updated, created, skippedPaid, refreshedAttendanceCount };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, targetPayrollId ? `payrolls/${targetPayrollId}` : 'payrolls');
    return { updated: 0, created: 0, skippedPaid: 0, refreshedAttendanceCount: 0 };
  }
}

export async function approveAndPayPayroll(
  uid: string,
  payroll: PayrollRun,
  payAccount: Account,
  accounts: Account[],
  loans: EmployeeLoan[],
  employees?: Employee[],
  salaryAccountOverride?: Account
): Promise<void> {
  const now = serverTimestamp();
  const paidAtIso = new Date().toISOString();
  const jeId = genId('je');

  const emp = employees?.find((e) => e.id === payroll.employeeId);
  const salaryExpAccount =
    salaryAccountOverride ||
    (payroll.salaryAccountId ? accounts.find((a) => a.id === payroll.salaryAccountId) : undefined) ||
    (emp?.salaryAccountId ? accounts.find((a) => a.id === emp.salaryAccountId) : undefined) ||
    accounts.find((a) => a.code === '05-001-0001') ||
    accounts.find((a) => a.accountType === 'Expense' && a.level === 3);

  const paidLoan = payroll.loanId ? loans.find((l) => l.id === payroll.loanId) : undefined;
  const advAccount =
    (paidLoan?.loanAccountId ? accounts.find((a) => a.id === paidLoan.loanAccountId) : undefined) ||
    accounts.find((a) => a.code === '01-001-0004') ||
    accounts.find((a) => a.name.includes('Advance'));

  const grossSalary = Number((payroll.baseSalary + payroll.overtimePay - payroll.absenceDeduction).toFixed(2));

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'payrolls', payroll.id), {
      status: 'Paid',
      paidAccountId: payAccount.id,
      ...(salaryExpAccount ? { salaryAccountId: salaryExpAccount.id } : {}),
      paidAt: paidAtIso,
      updatedAt: now,
    });

    if (paidLoan && payroll.loanDeduction > 0) {
      const nextRem = Number(Math.max(0, paidLoan.remainingBalance - payroll.loanDeduction).toFixed(2));
      batch.update(doc(db, 'employeeLoans', paidLoan.id), {
        remainingBalance: nextRem,
        status: nextRem <= 0.01 ? 'Settled' : 'Active',
        updatedAt: now,
      });
    }

    if (salaryExpAccount && grossSalary > 0) {
      const jeLines: JournalLine[] = [
        {
          accountId: salaryExpAccount.id,
          accountCode: salaryExpAccount.code,
          accountName: salaryExpAccount.name,
          debit: grossSalary,
          credit: 0,
          memo: `Payroll ${payroll.period} — ${payroll.employeeName}`,
        },
        {
          accountId: payAccount.id,
          accountCode: payAccount.code,
          accountName: payAccount.name,
          debit: 0,
          credit: payroll.netPay,
          memo: 'Net salary disbursement',
        },
      ];

      if (payroll.loanDeduction > 0 && advAccount) {
        jeLines.push({
          accountId: advAccount.id,
          accountCode: advAccount.code,
          accountName: advAccount.name,
          debit: 0,
          credit: payroll.loanDeduction,
          memo: paidLoan ? `${paidLoan.loanType} installment recovery` : 'Loan/Advance installment recovery',
        });
        batch.update(doc(db, 'accounts', advAccount.id), {
          balance: increment(-payroll.loanDeduction),
          updatedAt: now,
        });
      }

      batch.set(doc(db, 'journalEntries', jeId), {
        entryNumber: `JE-PAY-${Date.now().toString().slice(-5)}`,
        entryDate: todayIso(),
        description: `Payroll Paid (${payroll.period}) — ${payroll.employeeName}`,
        referenceType: 'Payroll',
        referenceId: payroll.id,
        lines: jeLines,
        totalDebit: grossSalary,
        totalCredit: Number((payroll.netPay + (payroll.loanDeduction > 0 && advAccount ? payroll.loanDeduction : 0)).toFixed(2)),
        status: 'Posted',
        ownerUid: uid,
        createdAt: now,
      });

      batch.update(doc(db, 'accounts', salaryExpAccount.id), { balance: increment(grossSalary), updatedAt: now });
      batch.update(doc(db, 'accounts', payAccount.id), { balance: increment(-payroll.netPay), updatedAt: now });
    }

    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `payrolls/${payroll.id}`);
  }
}

// ==========================================
// APPLICATION CREDENTIALS (PBKDF2-HMAC-SHA256)
// ==========================================
export async function upsertAppCredential(
  uid: string,
  params: {
    username: string;
    userType: 'staff' | 'employee';
    targetId: string;
    displayName: string;
    roleId?: string;
    roleName?: string;
    department?: string;
    password?: string;
    isActive: boolean;
    workspaceOwnerUid?: string;
  }
): Promise<string> {
  const cleanUsername = normalizeAppUsername(params.username);
  if (!cleanUsername || cleanUsername.length < 2) {
    throw new Error('Application username must be at least 2 valid characters.');
  }
  const credId = appCredentialDocId(cleanUsername);
  if (!credId) {
    throw new Error('Invalid application username format.');
  }

  const credRef = doc(db, 'appCredentials', credId);
  const now = serverTimestamp();

  try {
    const existingSnap = await getDoc(credRef);
    const rawPwd = (params.password || '').trim();

    if (existingSnap.exists()) {
      const existingData = existingSnap.data() as Partial<AppCredential>;
      if (existingData.targetId && existingData.targetId !== params.targetId) {
        throw new Error(`Username "@${cleanUsername}" is already assigned to another user.`);
      }
      const patch: Record<string, unknown> = {
        displayName: params.displayName.trim().slice(0, 120),
        isActive: Boolean(params.isActive),
        updatedAt: now,
      };
      if (params.roleId) patch.roleId = params.roleId;
      if (params.roleName) patch.roleName = params.roleName.trim().slice(0, 64);
      if (params.department) patch.department = params.department.trim().slice(0, 80);
      if (rawPwd) {
        const { saltHex, hashHex } = await hashAppPassword(rawPwd);
        patch.passwordSalt = saltHex;
        patch.passwordHash = hashHex;
      }
      await updateDoc(credRef, patch);
      return credId;
    }

    if (rawPwd.length < 6) {
      throw new Error('Initial application password must be at least 6 characters long.');
    }

    const { saltHex, hashHex } = await hashAppPassword(rawPwd);
    const data: Record<string, unknown> = {
      username: cleanUsername.slice(0, 64),
      userType: params.userType,
      targetId: params.targetId,
      displayName: params.displayName.trim().slice(0, 120),
      passwordSalt: saltHex,
      passwordHash: hashHex,
      isActive: Boolean(params.isActive),
      workspaceOwnerUid: params.workspaceOwnerUid || uid,
      ownerUid: uid,
      createdAt: now,
      updatedAt: now,
    };
    if (params.roleId) data.roleId = params.roleId;
    if (params.roleName) data.roleName = params.roleName.trim().slice(0, 64);
    if (params.department) data.department = params.department.trim().slice(0, 80);

    await setDoc(credRef, data);
    return credId;
  } catch (err) {
    if (err instanceof Error && (err.message.includes('already assigned') || err.message.includes('at least'))) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, `appCredentials/${credId}`);
  }
}

export async function authenticateAppCredential(
  identifier: string,
  password: string
): Promise<AppSession> {
  const cleanUsername = normalizeAppUsername(identifier);
  const credId = appCredentialDocId(cleanUsername);
  if (!credId || !password) {
    throw new Error('Please enter your application username and password.');
  }

  let credSnap;
  try {
    credSnap = await getDoc(doc(db, 'appCredentials', credId));
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `appCredentials/${credId}`);
  }

  if (!credSnap.exists()) {
    throw new Error('Invalid username or password. Please verify your application credentials.');
  }

  const data = credSnap.data() as AppCredential;
  if (!data.isActive) {
    throw new Error('This application user account is currently suspended or inactive. Contact your Administrator.');
  }

  const ok = await verifyAppPassword(password, data.passwordSalt, data.passwordHash);
  if (!ok) {
    throw new Error('Invalid username or password. Please verify your application credentials.');
  }

  return {
    credentialId: credId,
    username: data.username,
    userType: data.userType,
    targetId: data.targetId,
    displayName: data.displayName,
    roleId: data.roleId,
    roleName: data.roleName,
    department: data.department,
  };
}

export async function changeAppCredentialPassword(
  identifier: string,
  currentPassword: string,
  newPassword: string
): Promise<void> {
  const cleanUsername = normalizeAppUsername(identifier);
  const credId = appCredentialDocId(cleanUsername);
  if (!credId) {
    throw new Error('No active application username found for password update.');
  }
  if (!newPassword || newPassword.length < 6) {
    throw new Error('New password must be at least 6 characters long.');
  }

  const credRef = doc(db, 'appCredentials', credId);
  try {
    const snap = await getDoc(credRef);
    if (!snap.exists()) {
      throw new Error('Application credential record not found. Contact your Administrator.');
    }
    const data = snap.data() as AppCredential;
    const ok = await verifyAppPassword(currentPassword, data.passwordSalt, data.passwordHash);
    if (!ok) {
      throw new Error('Current password is incorrect.');
    }
    const { saltHex, hashHex } = await hashAppPassword(newPassword);
    await updateDoc(credRef, {
      passwordSalt: saltHex,
      passwordHash: hashHex,
      updatedAt: serverTimestamp(),
    });

    const currentUser = auth.currentUser;
    const targetEmail = resolveAppLoginEmail(cleanUsername);
    const usesPasswordProvider = Boolean(
      currentUser?.providerData?.some((p) => p.providerId === 'password')
    );
    if (
      currentUser &&
      usesPasswordProvider &&
      currentUser.email?.toLowerCase() === targetEmail
    ) {
      const cred = EmailAuthProvider.credential(currentUser.email, currentPassword);
      await reauthenticateWithCredential(currentUser, cred);
      await updatePassword(currentUser, newPassword);
    }
  } catch (err) {
    if (err instanceof Error && (err.message.includes('incorrect') || err.message.includes('not found') || err.message.includes('at least'))) {
      throw err;
    }
    handleFirestoreError(err, OperationType.UPDATE, `appCredentials/${credId}`);
  }
}

// ==========================================
// RBAC: ROLES & STAFF USERS
// ==========================================
export async function saveRole(
  uid: string,
  payload: { id?: string; name: string; description: string; permissions: RolePermissionsMap; isSystem?: boolean }
): Promise<string> {
  const id = payload.id || genId('role');
  const now = serverTimestamp();

  try {
    const batch = writeBatch(db);
    if (payload.id) {
      batch.update(doc(db, 'roles', id), {
        name: payload.name.trim(),
        description: payload.description.trim(),
        permissions: payload.permissions,
        updatedAt: now,
      });
    } else {
      batch.set(doc(db, 'roles', id), {
        name: payload.name.trim(),
        description: payload.description.trim(),
        isSystem: Boolean(payload.isSystem),
        permissions: payload.permissions,
        ownerUid: uid,
        createdAt: now,
        updatedAt: now,
      });
    }
    await batch.commit();
    return id;
  } catch (err) {
    handleFirestoreError(err, payload.id ? OperationType.UPDATE : OperationType.CREATE, `roles/${id}`);
  }
}

export async function saveStaffUser(
  uid: string,
  payload: {
    id?: string;
    uid?: string;
    username?: string;
    email: string;
    displayName: string;
    roleId: string;
    roleName: string;
    department: string;
    status: StaffUser['status'];
    password?: string;
    credentialId?: string;
    workspaceOwnerUid?: string;
  }
): Promise<string> {
  const docId = payload.id || payload.uid || genId('usr');
  const now = serverTimestamp();
  const normalizedEmail = resolveAppLoginEmail(payload.email || payload.username || '') || payload.email.trim().toLowerCase();
  const normalizedUsername = normalizeAppUsername(
    payload.username || formatDisplayUsername(normalizedEmail)
  ).slice(0, 64);
  const derivedCredId =
    payload.credentialId || (normalizedUsername ? appCredentialDocId(normalizedUsername) : '');

  try {
    if (payload.password && payload.password.trim().length > 0 && normalizedUsername) {
      await upsertAppCredential(uid, {
        username: normalizedUsername,
        userType: 'staff',
        targetId: docId,
        displayName: payload.displayName.trim(),
        roleId: payload.roleId,
        roleName: payload.roleName,
        department: payload.department.trim(),
        password: payload.password.trim(),
        isActive: payload.status === 'active',
        workspaceOwnerUid: payload.workspaceOwnerUid || uid,
      });
    } else if (payload.id) {
      const existingStaffSnap = await getDoc(doc(db, 'staffUsers', docId)).catch(() => null);
      const staffCredId =
        payload.credentialId ||
        (existingStaffSnap?.exists() ? String(existingStaffSnap.data()?.credentialId || '') : '') ||
        derivedCredId;
      if (staffCredId) {
        const existingCred = await getDoc(doc(db, 'appCredentials', staffCredId)).catch(() => null);
        if (existingCred && existingCred.exists()) {
          await updateDoc(doc(db, 'appCredentials', staffCredId), {
            displayName: payload.displayName.trim().slice(0, 120),
            roleId: payload.roleId,
            roleName: payload.roleName.trim().slice(0, 64),
            department: payload.department.trim().slice(0, 80),
            isActive: payload.status === 'active',
            updatedAt: now,
          });
        }
      }
    }

    const batch = writeBatch(db);
    if (payload.id) {
      batch.update(doc(db, 'staffUsers', docId), {
        displayName: payload.displayName.trim(),
        ...(normalizedUsername ? { username: normalizedUsername } : {}),
        ...(derivedCredId ? { credentialId: derivedCredId } : {}),
        roleId: payload.roleId,
        roleName: payload.roleName,
        department: payload.department.trim(),
        status: payload.status,
        updatedAt: now,
      });
    } else {
      batch.set(doc(db, 'staffUsers', docId), {
        uid: docId,
        ...(normalizedUsername ? { username: normalizedUsername } : {}),
        ...(derivedCredId ? { credentialId: derivedCredId } : {}),
        email: normalizedEmail,
        displayName: payload.displayName.trim(),
        roleId: payload.roleId,
        roleName: payload.roleName,
        department: payload.department.trim(),
        status: payload.status,
        workspaceOwnerUid: payload.workspaceOwnerUid || uid,
        ownerUid: uid,
        createdAt: now,
        updatedAt: now,
      });
    }

    if (payload.roleId === 'role_super_admin' && payload.status === 'active') {
      const adminSnap = await getDoc(doc(db, 'admins', docId));
      if (!adminSnap.exists()) {
        batch.set(doc(db, 'admins', docId), {
          uid: docId,
          email: normalizedEmail,
          createdAt: now,
        });
      }
    }

    await batch.commit();
    return docId;
  } catch (err) {
    if (err instanceof Error && (err.message.includes('already assigned') || err.message.includes('at least'))) {
      throw err;
    }
    handleFirestoreError(err, payload.id ? OperationType.UPDATE : OperationType.CREATE, `staffUsers/${docId}`);
  }
}

export async function resetStaffUserToSuperAdmin(
  cloudUser: FirebaseAuthUser,
  options: {
    username?: string;
    targetStaffId?: string;
    newPassword?: string;
    workspaceOwnerUid?: string;
  } = {}
): Promise<AppSession> {
  const cleanUsername = normalizeAppUsername(options.username || '');
  const cleanNewPwd = (options.newPassword || '').trim();
  if (cleanNewPwd && cleanNewPwd.length < 6) {
    throw new Error('New password must be at least 6 characters long (or leave blank to keep current).');
  }

  let targetStaffId = (options.targetStaffId || '').trim();
  let credId = cleanUsername ? appCredentialDocId(cleanUsername) : '';
  let credData: Partial<AppCredential> | null = null;

  try {
    if (credId) {
      const credSnap = await getDoc(doc(db, 'appCredentials', credId)).catch(() => null);
      if (credSnap?.exists()) {
        credData = credSnap.data() as Partial<AppCredential>;
        if (credData.userType === 'staff' && credData.targetId && !targetStaffId) {
          targetStaffId = credData.targetId;
        }
      }
    }

    if (!targetStaffId && cleanUsername) {
      const byUsername = await getDocs(
        query(collection(db, 'staffUsers'), where('username', '==', cleanUsername))
      ).catch(() => null);
      if (byUsername && !byUsername.empty) {
        targetStaffId = byUsername.docs[0].id;
      }
    }

    if (!targetStaffId) {
      const cloudStaffSnap = await getDoc(doc(db, 'staffUsers', cloudUser.uid)).catch(() => null);
      if (cloudStaffSnap?.exists()) {
        targetStaffId = cloudStaffSnap.id;
      }
    }

    let existingStaff: Record<string, unknown> | null = null;
    if (targetStaffId) {
      const staffSnap = await getDoc(doc(db, 'staffUsers', targetStaffId)).catch(() => null);
      if (staffSnap?.exists()) {
        existingStaff = staffSnap.data() as Record<string, unknown>;
        if (!credId && typeof existingStaff.credentialId === 'string' && existingStaff.credentialId) {
          credId = existingStaff.credentialId;
        }
        if (!credId && typeof existingStaff.username === 'string' && existingStaff.username) {
          credId = appCredentialDocId(existingStaff.username);
        }
      }
    }

    if (!targetStaffId && !cleanUsername) {
      throw new Error('Please enter the Application Username to reset back to Super Admin.');
    }

    const finalStaffId = targetStaffId || cloudUser.uid;
    const finalUsername =
      cleanUsername ||
      (typeof existingStaff?.username === 'string' && existingStaff.username) ||
      formatDisplayUsername(
        (typeof existingStaff?.email === 'string' && existingStaff.email) || cloudUser.email || 'admin'
      ) ||
      'admin';
    const finalCredId = credId || appCredentialDocId(finalUsername);
    const finalDisplayName =
      (typeof existingStaff?.displayName === 'string' && existingStaff.displayName) ||
      credData?.displayName ||
      cloudUser.displayName ||
      'Super Admin';
    const finalEmail = (
      (typeof existingStaff?.email === 'string' && existingStaff.email) ||
      cloudUser.email ||
      resolveAppLoginEmail(finalUsername)
    ).toLowerCase();
    const workspaceOwnerUid =
      options.workspaceOwnerUid ||
      (typeof existingStaff?.workspaceOwnerUid === 'string' && existingStaff.workspaceOwnerUid) ||
      cloudUser.uid;

    const now = serverTimestamp();
    const batch = writeBatch(db);

    const cloudAdminSnap = await getDoc(doc(db, 'admins', cloudUser.uid)).catch(() => null);
    if (!cloudAdminSnap?.exists()) {
      batch.set(doc(db, 'admins', cloudUser.uid), {
        uid: cloudUser.uid,
        email: (cloudUser.email || finalEmail).toLowerCase(),
        createdAt: now,
      });
    }

    if (finalStaffId !== cloudUser.uid) {
      const targetAdminSnap = await getDoc(doc(db, 'admins', finalStaffId)).catch(() => null);
      if (!targetAdminSnap?.exists()) {
        batch.set(doc(db, 'admins', finalStaffId), {
          uid: finalStaffId,
          email: finalEmail,
          createdAt: now,
        });
      }
    }

    if (existingStaff) {
      batch.update(doc(db, 'staffUsers', finalStaffId), {
        username: finalUsername,
        ...(finalCredId ? { credentialId: finalCredId } : {}),
        roleId: 'role_super_admin',
        roleName: 'Super Admin',
        status: 'active',
        updatedAt: now,
      });
    } else {
      batch.set(doc(db, 'staffUsers', finalStaffId), {
        uid: finalStaffId,
        username: finalUsername,
        ...(finalCredId ? { credentialId: finalCredId } : {}),
        email: finalEmail,
        displayName: finalDisplayName,
        roleId: 'role_super_admin',
        roleName: 'Super Admin',
        department: 'Executive Operations',
        status: 'active',
        workspaceOwnerUid,
        ownerUid: cloudUser.uid,
        createdAt: now,
        updatedAt: now,
      });
    }

    if (finalCredId) {
      const existingCredSnap = await getDoc(doc(db, 'appCredentials', finalCredId)).catch(() => null);
      if (existingCredSnap?.exists()) {
        const credPatch: Record<string, unknown> = {
          roleId: 'role_super_admin',
          roleName: 'Super Admin',
          isActive: true,
          updatedAt: now,
        };
        if (cleanNewPwd) {
          const { saltHex, hashHex } = await hashAppPassword(cleanNewPwd);
          credPatch.passwordSalt = saltHex;
          credPatch.passwordHash = hashHex;
        }
        batch.update(doc(db, 'appCredentials', finalCredId), credPatch);
      } else {
        if (!cleanNewPwd) {
          throw new Error(
            `Credential record for "@${finalUsername}" was not found. Enter a new 6+ character password to recreate this Super Admin logon.`
          );
        }
        const { saltHex, hashHex } = await hashAppPassword(cleanNewPwd);
        batch.set(doc(db, 'appCredentials', finalCredId), {
          username: finalUsername.slice(0, 64),
          userType: 'staff',
          targetId: finalStaffId,
          displayName: finalDisplayName.slice(0, 120),
          roleId: 'role_super_admin',
          roleName: 'Super Admin',
          department: 'Executive Operations',
          passwordSalt: saltHex,
          passwordHash: hashHex,
          isActive: true,
          workspaceOwnerUid,
          ownerUid: cloudUser.uid,
          createdAt: now,
          updatedAt: now,
        });
      }
    }

    await batch.commit();

    return {
      credentialId: finalCredId || appCredentialDocId(finalUsername),
      username: finalUsername,
      userType: 'staff',
      targetId: finalStaffId,
      displayName: finalDisplayName,
      roleId: 'role_super_admin',
      roleName: 'Super Admin',
      department:
        (typeof existingStaff?.department === 'string' && existingStaff.department) ||
        credData?.department ||
        'Executive Operations',
    };
  } catch (err) {
    if (
      err instanceof Error &&
      (err.message.includes('Please enter') ||
        err.message.includes('at least') ||
        err.message.includes('Credential record'))
    ) {
      throw err;
    }
    handleFirestoreError(err, OperationType.UPDATE, `staffUsers/${targetStaffId || cloudUser.uid}`);
  }
}

export async function createNewSuperAdminUser(
  cloudUser: FirebaseAuthUser,
  payload: {
    displayName: string;
    username: string;
    password: string;
    contactEmail?: string;
    workspaceOwnerUid?: string;
  }
): Promise<AppSession> {
  const cleanName = payload.displayName.trim();
  const cleanUsername = normalizeAppUsername(payload.username);
  const cleanPwd = (payload.password || '').trim();

  if (!cleanName) {
    throw new Error('Please enter a Display Name for the new Super Admin.');
  }
  if (!cleanUsername || cleanUsername.length < 2) {
    throw new Error('Super Admin Username must be at least 2 valid characters.');
  }
  if (cleanPwd.length < 6) {
    throw new Error('Password must be at least 6 characters long.');
  }

  const credId = appCredentialDocId(cleanUsername);
  if (!credId) {
    throw new Error('Invalid username format. Use letters, numbers, dot, underscore, or hyphen.');
  }

  try {
    const existingCredSnap = await getDoc(doc(db, 'appCredentials', credId)).catch(() => null);
    if (existingCredSnap?.exists()) {
      throw new Error(
        `Username "@${cleanUsername}" already exists. Use "Reset to Super Admin" for "@${cleanUsername}" or choose a different username.`
      );
    }

    const newStaffId = genId('usr');
    const workspaceOwnerUid = payload.workspaceOwnerUid || cloudUser.uid;
    const cleanEmail = (
      payload.contactEmail?.trim() || resolveAppLoginEmail(cleanUsername)
    ).toLowerCase();
    const { saltHex, hashHex } = await hashAppPassword(cleanPwd);
    const now = serverTimestamp();

    const batch = writeBatch(db);

    const cloudAdminSnap = await getDoc(doc(db, 'admins', cloudUser.uid)).catch(() => null);
    if (!cloudAdminSnap?.exists()) {
      batch.set(doc(db, 'admins', cloudUser.uid), {
        uid: cloudUser.uid,
        email: (cloudUser.email || cleanEmail).toLowerCase(),
        createdAt: now,
      });
    }

    batch.set(doc(db, 'admins', newStaffId), {
      uid: newStaffId,
      email: cleanEmail,
      createdAt: now,
    });

    batch.set(doc(db, 'staffUsers', newStaffId), {
      uid: newStaffId,
      username: cleanUsername.slice(0, 64),
      credentialId: credId,
      email: cleanEmail,
      displayName: cleanName.slice(0, 100),
      roleId: 'role_super_admin',
      roleName: 'Super Admin',
      department: 'Executive Operations',
      status: 'active',
      workspaceOwnerUid,
      ownerUid: cloudUser.uid,
      createdAt: now,
      updatedAt: now,
    });

    batch.set(doc(db, 'appCredentials', credId), {
      username: cleanUsername.slice(0, 64),
      userType: 'staff',
      targetId: newStaffId,
      displayName: cleanName.slice(0, 120),
      roleId: 'role_super_admin',
      roleName: 'Super Admin',
      department: 'Executive Operations',
      passwordSalt: saltHex,
      passwordHash: hashHex,
      isActive: true,
      workspaceOwnerUid,
      ownerUid: cloudUser.uid,
      createdAt: now,
      updatedAt: now,
    });

    await batch.commit();

    return {
      credentialId: credId,
      username: cleanUsername,
      userType: 'staff',
      targetId: newStaffId,
      displayName: cleanName,
      roleId: 'role_super_admin',
      roleName: 'Super Admin',
      department: 'Executive Operations',
    };
  } catch (err) {
    if (
      err instanceof Error &&
      (err.message.includes('Please enter') ||
        err.message.includes('must be at least') ||
        err.message.includes('already exists') ||
        err.message.includes('Invalid username'))
    ) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, `appCredentials/${credId}`);
  }
}

export async function saveCompanyProfile(
  uid: string,
  actorName: string,
  payload: {
    companyName: string;
    legalName?: string;
    tagline?: string;
    registrationNo?: string;
    taxId?: string;
    addressLine1: string;
    addressLine2?: string;
    addressLine3?: string;
    city?: string;
    country?: string;
    phone: string;
    email?: string;
    letterEmail?: string;
    website?: string;
    defaultCurrency: string;
    defaultSignerName?: string;
    defaultSignerTitle?: string;
    logoDataUrl?: string;
  },
  existing: CompanyProfile | null
): Promise<void> {
  const ref = doc(db, 'companyProfile', 'default');
  const now = serverTimestamp();

  const cleanData: Record<string, unknown> = {
    companyName: payload.companyName.trim().slice(0, 140),
    legalName: payload.legalName?.trim() ? payload.legalName.trim().slice(0, 160) : '',
    tagline: payload.tagline?.trim() ? payload.tagline.trim().slice(0, 160) : '',
    registrationNo: payload.registrationNo?.trim() ? payload.registrationNo.trim().slice(0, 80) : '',
    taxId: payload.taxId?.trim() ? payload.taxId.trim().slice(0, 80) : '',
    addressLine1: payload.addressLine1.trim().slice(0, 180),
    addressLine2: payload.addressLine2?.trim() ? payload.addressLine2.trim().slice(0, 180) : '',
    addressLine3: payload.addressLine3?.trim() ? payload.addressLine3.trim().slice(0, 180) : '',
    city: payload.city?.trim() ? payload.city.trim().slice(0, 80) : '',
    country: payload.country?.trim() ? payload.country.trim().slice(0, 80) : '',
    phone: payload.phone.trim().slice(0, 64),
    email: payload.email?.trim() ? payload.email.trim().slice(0, 180) : '',
    letterEmail: payload.letterEmail?.trim() ? payload.letterEmail.trim().slice(0, 180) : '',
    website: payload.website?.trim() ? payload.website.trim().slice(0, 180) : '',
    defaultCurrency: (payload.defaultCurrency || 'PKR').trim().slice(0, 12),
    defaultSignerName: payload.defaultSignerName?.trim()
      ? payload.defaultSignerName.trim().slice(0, 120)
      : '',
    defaultSignerTitle: payload.defaultSignerTitle?.trim()
      ? payload.defaultSignerTitle.trim().slice(0, 120)
      : '',
    logoDataUrl: payload.logoDataUrl?.trim() ? payload.logoDataUrl.trim().slice(0, 40000) : '',
    updatedByUid: uid,
    updatedByName: (actorName || 'Administrator').trim().slice(0, 120),
    updatedAt: now,
  };

  try {
    const batch = writeBatch(db);
    if (existing) {
      batch.update(ref, cleanData);
    } else {
      batch.set(ref, {
        ...cleanData,
        ownerUid: uid,
        createdAt: now,
      });
    }

    // Keep mobile config companyName in sync if doc exists
    const mobRef = doc(db, 'hrMobileConfig', 'default');
    const mobSnap = await getDoc(mobRef);
    if (mobSnap.exists()) {
      batch.update(mobRef, {
        companyName: cleanData.companyName,
        updatedByUid: uid,
        updatedByName: cleanData.updatedByName,
        updatedAt: now,
      });
    }

    await batch.commit();

    // Update client branding cache immediately
    const synthesized: CompanyProfile = {
      id: 'default',
      companyName: String(cleanData.companyName),
      legalName: String(cleanData.legalName || ''),
      tagline: String(cleanData.tagline || ''),
      registrationNo: String(cleanData.registrationNo || ''),
      taxId: String(cleanData.taxId || ''),
      addressLine1: String(cleanData.addressLine1),
      addressLine2: String(cleanData.addressLine2 || ''),
      addressLine3: String(cleanData.addressLine3 || ''),
      city: String(cleanData.city || ''),
      country: String(cleanData.country || ''),
      phone: String(cleanData.phone),
      email: String(cleanData.email || ''),
      letterEmail: String(cleanData.letterEmail || ''),
      website: String(cleanData.website || ''),
      defaultCurrency: String(cleanData.defaultCurrency),
      defaultSignerName: String(cleanData.defaultSignerName || ''),
      defaultSignerTitle: String(cleanData.defaultSignerTitle || ''),
      logoDataUrl: String(cleanData.logoDataUrl || ''),
      updatedByUid: uid,
      updatedByName: String(cleanData.updatedByName),
      ownerUid: existing?.ownerUid || uid,
    };
    saveCompanyBranding(companyProfileToBranding(synthesized));
  } catch (err) {
    handleFirestoreError(err, existing ? OperationType.UPDATE : OperationType.CREATE, 'companyProfile/default');
  }
}

// ==========================================
// HR LETTERS, WORDING/SIGNER CONFIG & AUDIT LOG
// ==========================================
export async function issueHrLetter(
  uid: string,
  payload: {
    letterType: HrLetterType;
    employeeId?: string;
    empCode?: string;
    recipientName: string;
    recipientEmail?: string;
    position: string;
    department: string;
    joiningDate: string;
    monthlySalary?: number;
    showSalary?: boolean;
    issueDate: string;
    bodyText: string;
    signerName: string;
    signerTitle: string;
    signatureDataUrl?: string;
    stampDataUrl?: string;
    showDigitalSignature?: boolean;
    showCompanyStamp?: boolean;
    actorName: string;
    actorEmail: string;
    maxExistingSequence?: number;
  }
): Promise<HrLetter> {
  const letterId = genId('lt');
  const auditId = genId('aud');
  const now = serverTimestamp();
  const timestampIso = new Date().toISOString();
  const typeMeta = HR_LETTER_TYPES.find((t) => t.key === payload.letterType) || HR_LETTER_TYPES[0];
  const monthlySalary =
    typeof payload.monthlySalary === 'number' && payload.monthlySalary > 0
      ? payload.monthlySalary
      : 0;
  const showSalary = payload.showSalary !== false && monthlySalary > 0;
  const salaryInWords = showSalary ? pkrSalaryInWords(monthlySalary).slice(0, 240) : '';
  const trimmedBody = payload.bodyText.trim().slice(0, 8000);
  const { bodyAboveSignature, acceptanceBelowSignature } = splitLetterBodyAtAcceptance(trimmedBody);
  const safeBodyAbove = (bodyAboveSignature || trimmedBody).slice(0, 6000);
  const safeAcceptance = acceptanceBelowSignature ? acceptanceBelowSignature.slice(0, 3000) : '';
  const safeSigUrl = payload.signatureDataUrl?.trim()
    ? payload.signatureDataUrl.trim().slice(0, 40000)
    : '';
  const safeStampUrl = payload.stampDataUrl?.trim()
    ? payload.stampDataUrl.trim().slice(0, 40000)
    : '';
  const showDigitalSignature =
    payload.showDigitalSignature !== undefined ? payload.showDigitalSignature : Boolean(safeSigUrl);
  const showCompanyStamp =
    payload.showCompanyStamp !== undefined ? payload.showCompanyStamp : Boolean(safeStampUrl);

  const counterRef = doc(db, 'hrLetterCounters', 'default');
  const letterRef = doc(db, 'hrLetters', letterId);
  const auditRef = doc(db, 'auditLogs', auditId);

  try {
    const issuedLetter = await runTransaction(db, async (tx) => {
      const counterSnap = await tx.get(counterRef);
      const seq = counterSnap.exists()
        ? Math.max(1, Number(counterSnap.data().nextNumber) || 1)
        : Math.max(1, (payload.maxExistingSequence || 0) + 1);
      const letterNumber = `LT-${String(seq).padStart(4, '0')}`;

      if (counterSnap.exists()) {
        tx.update(counterRef, {
          nextNumber: seq + 1,
          lastLetterNumber: letterNumber,
          updatedAt: now,
        });
      } else {
        tx.set(counterRef, {
          nextNumber: seq + 1,
          lastLetterNumber: letterNumber,
          ownerUid: uid,
          createdAt: now,
          updatedAt: now,
        });
      }

      const letterDocData: Record<string, unknown> = {
        letterNumber,
        letterType: payload.letterType,
        letterTitle: typeMeta.docTitle.slice(0, 80),
        recipientName: payload.recipientName.trim().slice(0, 120),
        position: payload.position.trim().slice(0, 100),
        department: payload.department.trim().slice(0, 80),
        joiningDate: payload.joiningDate.slice(0, 20),
        showSalary,
        issueDate: payload.issueDate.slice(0, 20),
        bodyText: trimmedBody,
        bodyAboveSignature: safeBodyAbove,
        signerName: payload.signerName.trim().slice(0, 120),
        signerTitle: payload.signerTitle.trim().slice(0, 120),
        showDigitalSignature,
        showCompanyStamp,
        issuedByUid: uid,
        issuedByName: payload.actorName.trim().slice(0, 120),
        issuedByEmail: payload.actorEmail.trim().slice(0, 180),
        ownerUid: uid,
        createdAt: now,
      };
      if (showSalary) {
        letterDocData.monthlySalary = monthlySalary;
        letterDocData.salaryInWords = salaryInWords;
      }
      if (payload.employeeId) letterDocData.employeeId = payload.employeeId;
      if (payload.empCode?.trim()) letterDocData.empCode = payload.empCode.trim().slice(0, 32);
      if (payload.recipientEmail?.trim()) letterDocData.recipientEmail = payload.recipientEmail.trim().slice(0, 180);
      if (safeAcceptance) letterDocData.acceptanceBelowSignature = safeAcceptance;
      if (safeSigUrl) letterDocData.signatureDataUrl = safeSigUrl;
      if (safeStampUrl) letterDocData.stampDataUrl = safeStampUrl;

      tx.set(letterRef, letterDocData);

      const salaryDetail = showSalary
        ? `Salary: PKR ${monthlySalary.toLocaleString('en-PK')} (${salaryInWords})`
        : 'Salary: Not printed (optional)';

      tx.set(auditRef, {
        category: 'hr_letter',
        action: 'LETTER_ISSUED',
        targetId: letterId,
        targetLabel: letterNumber,
        summary: `Issued ${typeMeta.label} (${letterNumber}) to ${payload.recipientName.trim()}`,
        details: `Position: ${payload.position.trim()} · Department: ${payload.department.trim()} · ${salaryDetail} · Signer: ${payload.signerName.trim()} (${payload.signerTitle.trim()})`.slice(0, 2000),
        actorUid: uid,
        actorName: payload.actorName.trim().slice(0, 120),
        actorEmail: payload.actorEmail.trim().slice(0, 180),
        timestampIso,
        ownerUid: uid,
        createdAt: now,
      });

      return {
        id: letterId,
        letterNumber,
        letterType: payload.letterType,
        letterTitle: typeMeta.docTitle,
        employeeId: payload.employeeId,
        empCode: payload.empCode?.trim(),
        recipientName: payload.recipientName.trim(),
        recipientEmail: payload.recipientEmail?.trim(),
        position: payload.position.trim(),
        department: payload.department.trim(),
        joiningDate: payload.joiningDate,
        ...(showSalary ? { monthlySalary, salaryInWords } : {}),
        showSalary,
        issueDate: payload.issueDate,
        bodyText: trimmedBody,
        bodyAboveSignature: safeBodyAbove,
        ...(safeAcceptance ? { acceptanceBelowSignature: safeAcceptance } : {}),
        signerName: payload.signerName.trim(),
        signerTitle: payload.signerTitle.trim(),
        ...(safeSigUrl ? { signatureDataUrl: safeSigUrl } : {}),
        ...(safeStampUrl ? { stampDataUrl: safeStampUrl } : {}),
        showDigitalSignature,
        showCompanyStamp,
        issuedByUid: uid,
        issuedByName: payload.actorName.trim(),
        issuedByEmail: payload.actorEmail.trim(),
        ownerUid: uid,
      } satisfies HrLetter;
    });

    return issuedLetter;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `hrLetters/${letterId}`);
  }
}

export async function updateHrLetter(
  uid: string,
  payload: {
    existing: HrLetter;
    letterType: HrLetterType;
    employeeId?: string;
    empCode?: string;
    recipientName: string;
    recipientEmail?: string;
    position: string;
    department: string;
    joiningDate: string;
    monthlySalary?: number;
    showSalary?: boolean;
    issueDate: string;
    bodyText: string;
    signerName: string;
    signerTitle: string;
    signatureDataUrl?: string;
    stampDataUrl?: string;
    showDigitalSignature?: boolean;
    showCompanyStamp?: boolean;
    actorName: string;
    actorEmail: string;
  }
): Promise<HrLetter> {
  const { existing } = payload;
  const letterRef = doc(db, 'hrLetters', existing.id);
  const auditRef = doc(db, 'auditLogs', genId('aud'));
  const now = serverTimestamp();
  const timestampIso = new Date().toISOString();
  const typeMeta = HR_LETTER_TYPES.find((t) => t.key === payload.letterType) || HR_LETTER_TYPES[0];
  const monthlySalary =
    typeof payload.monthlySalary === 'number' && payload.monthlySalary > 0
      ? payload.monthlySalary
      : 0;
  const showSalary = payload.showSalary !== false && monthlySalary > 0;
  const salaryInWords = showSalary ? pkrSalaryInWords(monthlySalary).slice(0, 240) : '';
  const trimmedBody = payload.bodyText.trim().slice(0, 8000);
  const { bodyAboveSignature, acceptanceBelowSignature } = splitLetterBodyAtAcceptance(trimmedBody);
  const safeBodyAbove = (bodyAboveSignature || trimmedBody).slice(0, 6000);
  const safeAcceptance = acceptanceBelowSignature ? acceptanceBelowSignature.slice(0, 3000) : '';
  const safeSigUrl = payload.signatureDataUrl?.trim()
    ? payload.signatureDataUrl.trim().slice(0, 40000)
    : '';
  const safeStampUrl = payload.stampDataUrl?.trim()
    ? payload.stampDataUrl.trim().slice(0, 40000)
    : '';
  const showDigitalSignature =
    payload.showDigitalSignature !== undefined ? payload.showDigitalSignature : Boolean(safeSigUrl);
  const showCompanyStamp =
    payload.showCompanyStamp !== undefined ? payload.showCompanyStamp : Boolean(safeStampUrl);
  const cleanEmpCode = payload.empCode?.trim().slice(0, 32) || '';
  const cleanRecipientEmail = payload.recipientEmail?.trim().slice(0, 180) || '';
  const cleanActorName = payload.actorName.trim().slice(0, 120) || 'Administrator';
  const cleanSignerName = payload.signerName.trim().slice(0, 120);
  const cleanSignerTitle = payload.signerTitle.trim().slice(0, 120);

  try {
    const batch = writeBatch(db);
    const updateData: Record<string, unknown> = {
      letterType: payload.letterType,
      letterTitle: typeMeta.docTitle.slice(0, 80),
      recipientName: payload.recipientName.trim().slice(0, 120),
      position: payload.position.trim().slice(0, 100),
      department: payload.department.trim().slice(0, 80),
      joiningDate: payload.joiningDate.slice(0, 20),
      showSalary,
      issueDate: payload.issueDate.slice(0, 20),
      bodyText: trimmedBody,
      bodyAboveSignature: safeBodyAbove,
      signerName: cleanSignerName,
      signerTitle: cleanSignerTitle,
      showDigitalSignature,
      showCompanyStamp,
      updatedByUid: uid,
      updatedByName: cleanActorName,
      updatedAt: now,
      employeeId: payload.employeeId || deleteField(),
      empCode: cleanEmpCode || deleteField(),
      recipientEmail: cleanRecipientEmail || deleteField(),
      monthlySalary: showSalary ? monthlySalary : deleteField(),
      salaryInWords: showSalary ? salaryInWords : deleteField(),
      acceptanceBelowSignature: safeAcceptance || deleteField(),
      signatureDataUrl: safeSigUrl || deleteField(),
      stampDataUrl: safeStampUrl || deleteField(),
    };

    batch.update(letterRef, updateData);

    const salaryDetail = showSalary
      ? `Salary: PKR ${monthlySalary.toLocaleString('en-PK')}`
      : 'Salary: Not printed';
    batch.set(auditRef, {
      category: 'hr_letter',
      action: 'LETTER_UPDATED',
      targetId: existing.id,
      targetLabel: existing.letterNumber,
      summary: `Edited ${typeMeta.label} (${existing.letterNumber}) for ${payload.recipientName.trim()}`,
      details: `Position: ${payload.position.trim()} · Department: ${payload.department.trim()} · ${salaryDetail} · Signer: ${cleanSignerName} (${cleanSignerTitle})`.slice(0, 2000),
      actorUid: uid,
      actorName: cleanActorName,
      actorEmail: payload.actorEmail.trim().slice(0, 180),
      timestampIso,
      ownerUid: existing.ownerUid || uid,
      createdAt: now,
    });

    await batch.commit();

    return {
      ...existing,
      letterType: payload.letterType,
      letterTitle: typeMeta.docTitle,
      employeeId: payload.employeeId || undefined,
      empCode: cleanEmpCode || undefined,
      recipientName: payload.recipientName.trim(),
      recipientEmail: cleanRecipientEmail || undefined,
      position: payload.position.trim(),
      department: payload.department.trim(),
      joiningDate: payload.joiningDate,
      monthlySalary: showSalary ? monthlySalary : undefined,
      salaryInWords: showSalary ? salaryInWords : undefined,
      showSalary,
      issueDate: payload.issueDate,
      bodyText: trimmedBody,
      bodyAboveSignature: safeBodyAbove,
      acceptanceBelowSignature: safeAcceptance || undefined,
      signerName: cleanSignerName,
      signerTitle: cleanSignerTitle,
      signatureDataUrl: safeSigUrl || undefined,
      stampDataUrl: safeStampUrl || undefined,
      showDigitalSignature,
      showCompanyStamp,
      updatedByUid: uid,
      updatedByName: cleanActorName,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `hrLetters/${existing.id}`);
  }
}

export async function saveHrLetterWordingConfig(
  uid: string,
  payload: {
    letterType: HrLetterType;
    templates: Record<HrLetterType, string>;
    signerName: string;
    signerTitle: string;
    signatureDataUrl?: string;
    stampDataUrl?: string;
    showDigitalSignature?: boolean;
    showCompanyStamp?: boolean;
    action: 'WORDING_UPDATED' | 'WORDING_REVERTED';
    previousWording?: string;
    actorName: string;
    actorEmail: string;
  }
): Promise<void> {
  const configRef = doc(db, 'hrLetterConfig', 'default');
  const auditRef = doc(db, 'auditLogs', genId('aud'));
  const now = serverTimestamp();
  const timestampIso = new Date().toISOString();
  const typeMeta = HR_LETTER_TYPES.find((t) => t.key === payload.letterType) || HR_LETTER_TYPES[0];

  const cleanTemplates: Record<HrLetterType, string> = {
    offer: (payload.templates.offer ?? DEFAULT_HR_LETTER_TEMPLATES.offer).slice(0, 6000),
    appointment: (payload.templates.appointment ?? DEFAULT_HR_LETTER_TEMPLATES.appointment).slice(0, 6000),
    confirmation: (payload.templates.confirmation ?? DEFAULT_HR_LETTER_TEMPLATES.confirmation).slice(0, 6000),
    salary_certificate: (payload.templates.salary_certificate ?? DEFAULT_HR_LETTER_TEMPLATES.salary_certificate).slice(0, 6000),
    experience: (payload.templates.experience ?? DEFAULT_HR_LETTER_TEMPLATES.experience).slice(0, 6000),
  };

  try {
    const existingSnap = await getDoc(configRef);
    const batch = writeBatch(db);
    const safeSignerName = (payload.signerName || DEFAULT_HR_SIGNER.signerName).trim().slice(0, 120);
    const safeSignerTitle = (payload.signerTitle || DEFAULT_HR_SIGNER.signerTitle).trim().slice(0, 120);

    if (existingSnap.exists()) {
      batch.update(configRef, {
        signerName: safeSignerName,
        signerTitle: safeSignerTitle,
        templates: cleanTemplates,
        updatedByUid: uid,
        updatedByName: payload.actorName.trim().slice(0, 120),
        updatedAt: now,
      });
    } else {
      const safeSig = payload.signatureDataUrl?.trim().slice(0, 40000) || '';
      const safeStamp = payload.stampDataUrl?.trim().slice(0, 40000) || '';
      batch.set(configRef, {
        signerName: safeSignerName,
        signerTitle: safeSignerTitle,
        ...(safeSig ? { signatureDataUrl: safeSig } : {}),
        ...(safeStamp ? { stampDataUrl: safeStamp } : {}),
        ...(payload.showDigitalSignature !== undefined
          ? { showDigitalSignature: payload.showDigitalSignature }
          : {}),
        ...(payload.showCompanyStamp !== undefined
          ? { showCompanyStamp: payload.showCompanyStamp }
          : {}),
        templates: cleanTemplates,
        updatedByUid: uid,
        updatedByName: payload.actorName.trim().slice(0, 120),
        ownerUid: uid,
        createdAt: now,
        updatedAt: now,
      });
    }

    const summary =
      payload.action === 'WORDING_REVERTED'
        ? `Reverted standard wording for ${typeMeta.label} back to system default`
        : `Updated standard wording for ${typeMeta.label}`;
    const newWording = cleanTemplates[payload.letterType];
    const details =
      payload.action === 'WORDING_REVERTED'
        ? `Restored default wording for ${typeMeta.label} (${newWording.length} chars).`
        : `Updated ${typeMeta.label} template (${payload.previousWording?.length ?? 0} → ${newWording.length} chars).`;

    batch.set(auditRef, {
      category: 'hr_letter_config',
      action: payload.action,
      targetId: payload.letterType,
      targetLabel: typeMeta.label,
      summary: summary.slice(0, 400),
      details: details.slice(0, 2000),
      actorUid: uid,
      actorName: payload.actorName.trim().slice(0, 120),
      actorEmail: payload.actorEmail.trim().slice(0, 180),
      timestampIso,
      ownerUid: uid,
      createdAt: now,
    });

    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'hrLetterConfig/default');
  }
}

export async function saveHrLetterSignerConfig(
  uid: string,
  payload: {
    signerName: string;
    signerTitle: string;
    signatureDataUrl?: string;
    stampDataUrl?: string;
    showDigitalSignature?: boolean;
    showCompanyStamp?: boolean;
    previousSignerName: string;
    previousSignerTitle: string;
    templates: Record<HrLetterType, string>;
    actorName: string;
    actorEmail: string;
  }
): Promise<void> {
  const configRef = doc(db, 'hrLetterConfig', 'default');
  const auditRef = doc(db, 'auditLogs', genId('aud'));
  const now = serverTimestamp();
  const timestampIso = new Date().toISOString();

  const cleanTemplates: Record<HrLetterType, string> = {
    offer: (payload.templates.offer ?? DEFAULT_HR_LETTER_TEMPLATES.offer).slice(0, 6000),
    appointment: (payload.templates.appointment ?? DEFAULT_HR_LETTER_TEMPLATES.appointment).slice(0, 6000),
    confirmation: (payload.templates.confirmation ?? DEFAULT_HR_LETTER_TEMPLATES.confirmation).slice(0, 6000),
    salary_certificate: (payload.templates.salary_certificate ?? DEFAULT_HR_LETTER_TEMPLATES.salary_certificate).slice(0, 6000),
    experience: (payload.templates.experience ?? DEFAULT_HR_LETTER_TEMPLATES.experience).slice(0, 6000),
  };

  const safeName = payload.signerName.trim().slice(0, 120);
  const safeTitle = payload.signerTitle.trim().slice(0, 120);
  const safeSig = payload.signatureDataUrl?.trim().slice(0, 40000) || '';
  const safeStamp = payload.stampDataUrl?.trim().slice(0, 40000) || '';
  const showSig =
    payload.showDigitalSignature !== undefined ? payload.showDigitalSignature : Boolean(safeSig);
  const showStamp =
    payload.showCompanyStamp !== undefined ? payload.showCompanyStamp : Boolean(safeStamp);

  try {
    const existingSnap = await getDoc(configRef);
    const batch = writeBatch(db);
    if (existingSnap.exists()) {
      batch.update(configRef, {
        signerName: safeName,
        signerTitle: safeTitle,
        signatureDataUrl: safeSig || deleteField(),
        stampDataUrl: safeStamp || deleteField(),
        showDigitalSignature: showSig,
        showCompanyStamp: showStamp,
        templates: cleanTemplates,
        updatedByUid: uid,
        updatedByName: payload.actorName.trim().slice(0, 120),
        updatedAt: now,
      });
    } else {
      batch.set(configRef, {
        signerName: safeName,
        signerTitle: safeTitle,
        ...(safeSig ? { signatureDataUrl: safeSig } : {}),
        ...(safeStamp ? { stampDataUrl: safeStamp } : {}),
        showDigitalSignature: showSig,
        showCompanyStamp: showStamp,
        templates: cleanTemplates,
        updatedByUid: uid,
        updatedByName: payload.actorName.trim().slice(0, 120),
        ownerUid: uid,
        createdAt: now,
        updatedAt: now,
      });
    }

    batch.set(auditRef, {
      category: 'hr_letter_config',
      action: 'SIGNER_UPDATED',
      targetId: 'signer',
      targetLabel: 'Authorized Signer',
      summary: `Set HR letter signer to ${safeName} (${safeTitle})`.slice(0, 400),
      details: `Previous: ${payload.previousSignerName} (${payload.previousSignerTitle}) → New: ${safeName} (${safeTitle}) · Digital Signature: ${showSig && safeSig ? 'Enabled' : 'Off'} · Stamp: ${showStamp && safeStamp ? 'Enabled' : 'Off'}`.slice(0, 2000),
      actorUid: uid,
      actorName: payload.actorName.trim().slice(0, 120),
      actorEmail: payload.actorEmail.trim().slice(0, 180),
      timestampIso,
      ownerUid: uid,
      createdAt: now,
    });

    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'hrLetterConfig/default');
  }
}

// ==========================================
// PAKISTAN LEAVE SETUP, ASSIGNMENTS & TRACKER
// ==========================================
export const PAKISTAN_DEFAULT_LEAVE_TYPES: Array<{
  code: string;
  name: string;
  daysPerYear: number;
  isUnlimited: boolean;
  isPaid: boolean;
  carryForwardMax: number;
  afterMonthsOfService: number;
  encashable: boolean;
  halfDayAllowed: boolean;
  isPakistanDefault: boolean;
  status: 'Active' | 'Inactive';
}> = [
  {
    code: 'CL',
    name: 'Casual leave',
    daysPerYear: 10,
    isUnlimited: false,
    isPaid: true,
    carryForwardMax: 0,
    afterMonthsOfService: 0,
    encashable: false,
    halfDayAllowed: true,
    isPakistanDefault: true,
    status: 'Active',
  },
  {
    code: 'SL',
    name: 'Sick leave',
    daysPerYear: 8,
    isUnlimited: false,
    isPaid: true,
    carryForwardMax: 0,
    afterMonthsOfService: 0,
    encashable: false,
    halfDayAllowed: true,
    isPakistanDefault: true,
    status: 'Active',
  },
  {
    code: 'AL',
    name: 'Annual leave',
    daysPerYear: 14,
    isUnlimited: false,
    isPaid: true,
    carryForwardMax: 14,
    afterMonthsOfService: 12,
    encashable: true,
    halfDayAllowed: false,
    isPakistanDefault: true,
    status: 'Active',
  },
  {
    code: 'UL',
    name: 'Unpaid leave',
    daysPerYear: 0,
    isUnlimited: true,
    isPaid: false,
    carryForwardMax: 0,
    afterMonthsOfService: 0,
    encashable: false,
    halfDayAllowed: true,
    isPakistanDefault: true,
    status: 'Active',
  },
];

export async function loadPakistanDefaultLeaveTypes(
  uid: string,
  existingLeaveTypes: LeaveType[]
): Promise<number> {
  const now = serverTimestamp();
  try {
    const batch = writeBatch(db);
    let touched = 0;

    for (const def of PAKISTAN_DEFAULT_LEAVE_TYPES) {
      const existing = existingLeaveTypes.find(
        (lt) => lt.code.trim().toUpperCase() === def.code
      );
      if (existing) {
        batch.update(doc(db, 'leaveTypes', existing.id), {
          code: def.code,
          name: def.name,
          daysPerYear: def.daysPerYear,
          isUnlimited: def.isUnlimited,
          isPaid: def.isPaid,
          carryForwardMax: def.carryForwardMax,
          afterMonthsOfService: def.afterMonthsOfService,
          encashable: def.encashable,
          halfDayAllowed: def.halfDayAllowed,
          status: 'Active',
          updatedAt: now,
        });
      } else {
        const id = genId('ltp');
        batch.set(doc(db, 'leaveTypes', id), {
          ...def,
          ownerUid: uid,
          createdAt: now,
          updatedAt: now,
        });
      }
      touched++;
    }

    await batch.commit();
    return touched;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'leaveTypes');
  }
}

export async function saveLeaveType(
  uid: string,
  payload: {
    id?: string;
    code: string;
    name: string;
    daysPerYear: number;
    isUnlimited: boolean;
    isPaid: boolean;
    carryForwardMax: number;
    afterMonthsOfService: number;
    encashable: boolean;
    halfDayAllowed: boolean;
    isPakistanDefault?: boolean;
    status: LeaveType['status'];
  }
): Promise<string> {
  const docId = payload.id || genId('ltp');
  const now = serverTimestamp();
  const safeDays = payload.isUnlimited ? 0 : Math.min(366, Math.max(0, Number(payload.daysPerYear) || 0));
  const safeCarry = Math.min(366, Math.max(0, Number(payload.carryForwardMax) || 0));
  const safeMonths = Math.min(120, Math.max(0, Number(payload.afterMonthsOfService) || 0));

  try {
    if (payload.id) {
      await updateDoc(doc(db, 'leaveTypes', docId), {
        code: payload.code.trim().toUpperCase().slice(0, 16),
        name: payload.name.trim().slice(0, 80),
        daysPerYear: safeDays,
        isUnlimited: Boolean(payload.isUnlimited),
        isPaid: Boolean(payload.isPaid),
        carryForwardMax: safeCarry,
        afterMonthsOfService: safeMonths,
        encashable: Boolean(payload.encashable),
        halfDayAllowed: Boolean(payload.halfDayAllowed),
        status: payload.status,
        updatedAt: now,
      });
    } else {
      await setDoc(doc(db, 'leaveTypes', docId), {
        code: payload.code.trim().toUpperCase().slice(0, 16),
        name: payload.name.trim().slice(0, 80),
        daysPerYear: safeDays,
        isUnlimited: Boolean(payload.isUnlimited),
        isPaid: Boolean(payload.isPaid),
        carryForwardMax: safeCarry,
        afterMonthsOfService: safeMonths,
        encashable: Boolean(payload.encashable),
        halfDayAllowed: Boolean(payload.halfDayAllowed),
        isPakistanDefault: Boolean(payload.isPakistanDefault),
        status: payload.status,
        ownerUid: uid,
        createdAt: now,
        updatedAt: now,
      });
    }
    return docId;
  } catch (err) {
    handleFirestoreError(err, payload.id ? OperationType.UPDATE : OperationType.CREATE, `leaveTypes/${docId}`);
  }
}

export async function assignLeaveQuota(
  uid: string,
  payload: {
    employee: Employee;
    leaveType: LeaveType;
    year: number;
    allocatedDays: number;
    carryForwardDays: number;
    status: LeaveAssignment['status'];
    notes?: string;
    existingAssignments: LeaveAssignment[];
  }
): Promise<string> {
  const existing = payload.existingAssignments.find(
    (a) =>
      a.employeeId === payload.employee.id &&
      a.leaveTypeId === payload.leaveType.id &&
      a.year === payload.year
  );
  const docId = existing?.id || genId('las');
  const now = serverTimestamp();
  const empEmail = resolveLinkedEmployeeEmail(payload.employee);
  const safeAllocated = payload.leaveType.isUnlimited
    ? 0
    : Math.min(366, Math.max(0, Number(payload.allocatedDays) || 0));
  const safeCarry = payload.leaveType.isUnlimited
    ? 0
    : Math.min(366, Math.max(0, Number(payload.carryForwardDays) || 0));

  try {
    if (existing) {
      await updateDoc(doc(db, 'leaveAssignments', docId), {
        ...(empEmail ? { employeeEmail: empEmail } : {}),
        allocatedDays: safeAllocated,
        carryForwardDays: safeCarry,
        isUnlimited: Boolean(payload.leaveType.isUnlimited),
        status: payload.status,
        notes: payload.notes?.trim() ? payload.notes.trim().slice(0, 240) : deleteField(),
        updatedAt: now,
      });
    } else {
      await setDoc(doc(db, 'leaveAssignments', docId), {
        employeeId: payload.employee.id,
        employeeName: payload.employee.fullName.trim().slice(0, 120),
        ...(empEmail ? { employeeEmail: empEmail } : {}),
        leaveTypeId: payload.leaveType.id,
        leaveCode: payload.leaveType.code.trim().slice(0, 16),
        leaveName: payload.leaveType.name.trim().slice(0, 80),
        year: Math.min(2100, Math.max(2000, Math.round(payload.year))),
        allocatedDays: safeAllocated,
        carryForwardDays: safeCarry,
        isUnlimited: Boolean(payload.leaveType.isUnlimited),
        status: payload.status,
        ...(payload.notes?.trim() ? { notes: payload.notes.trim().slice(0, 240) } : {}),
        ownerUid: uid,
        createdAt: now,
        updatedAt: now,
      });
    }
    return docId;
  } catch (err) {
    handleFirestoreError(err, existing ? OperationType.UPDATE : OperationType.CREATE, `leaveAssignments/${docId}`);
  }
}

export async function assignAllActiveLeavesToEmployees(
  uid: string,
  employees: Employee[],
  leaveTypes: LeaveType[],
  existingAssignments: LeaveAssignment[],
  year: number
): Promise<number> {
  const activeEmployees = employees.filter((e) => e.status === 'Active');
  const activeTypes = leaveTypes.filter((lt) => lt.status === 'Active');
  if (activeEmployees.length === 0 || activeTypes.length === 0) return 0;

  const now = serverTimestamp();
  const safeYear = Math.min(2100, Math.max(2000, Math.round(year)));
  let createdCount = 0;

  try {
    let batch = writeBatch(db);
    let ops = 0;

    for (const emp of activeEmployees) {
      const empEmail = resolveLinkedEmployeeEmail(emp);
      for (const lt of activeTypes) {
        const existsAlready = existingAssignments.some(
          (a) => a.employeeId === emp.id && a.leaveTypeId === lt.id && a.year === safeYear
        );
        if (existsAlready) continue;

        const id = genId('las');
        batch.set(doc(db, 'leaveAssignments', id), {
          employeeId: emp.id,
          employeeName: emp.fullName.trim().slice(0, 120),
          ...(empEmail ? { employeeEmail: empEmail } : {}),
          leaveTypeId: lt.id,
          leaveCode: lt.code.trim().slice(0, 16),
          leaveName: lt.name.trim().slice(0, 80),
          year: safeYear,
          allocatedDays: lt.isUnlimited ? 0 : Math.min(366, Math.max(0, Number(lt.daysPerYear) || 0)),
          carryForwardDays: 0,
          isUnlimited: Boolean(lt.isUnlimited),
          status: 'Active',
          ownerUid: uid,
          createdAt: now,
          updatedAt: now,
        });
        createdCount++;
        ops++;
        if (ops >= 400) {
          await batch.commit();
          batch = writeBatch(db);
          ops = 0;
        }
      }
    }

    if (ops > 0) {
      await batch.commit();
    }
    return createdCount;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'leaveAssignments');
  }
}

export async function recordEmployeeLeave(
  uid: string,
  payload: {
    employee: Employee;
    leaveType: LeaveType;
    startDate: string;
    endDate: string;
    isHalfDay: boolean;
    halfDaySession?: 'First Half' | 'Second Half';
    daysCount: number;
    reason?: string;
    status: EmployeeLeave['status'];
    approvedBy?: string;
  }
): Promise<string> {
  const id = genId('elv');
  const now = serverTimestamp();
  const year = parseInt(payload.startDate.slice(0, 4), 10) || new Date().getFullYear();
  const empEmail = resolveEmployeeRecordWriteEmail(payload.employee);
  const safeDays = payload.isHalfDay
    ? 0.5
    : Math.min(366, Math.max(0.5, Number(payload.daysCount) || 1));

  try {
    await setDoc(doc(db, 'employeeLeaves', id), {
      employeeId: payload.employee.id,
      employeeName: payload.employee.fullName.trim().slice(0, 120),
      ...(empEmail ? { employeeEmail: empEmail } : {}),
      leaveTypeId: payload.leaveType.id,
      leaveCode: payload.leaveType.code.trim().slice(0, 16),
      leaveName: payload.leaveType.name.trim().slice(0, 80),
      year: Math.min(2100, Math.max(2000, year)),
      startDate: payload.startDate.slice(0, 20),
      endDate: (payload.isHalfDay ? payload.startDate : payload.endDate).slice(0, 20),
      isHalfDay: Boolean(payload.isHalfDay),
      ...(payload.isHalfDay
        ? { halfDaySession: payload.halfDaySession || 'First Half' }
        : {}),
      daysCount: safeDays,
      isPaid: Boolean(payload.leaveType.isPaid),
      ...(payload.reason?.trim() ? { reason: payload.reason.trim().slice(0, 400) } : {}),
      status: payload.status,
      ...(payload.status === 'Approved' && payload.approvedBy?.trim()
        ? { approvedBy: payload.approvedBy.trim().slice(0, 120) }
        : {}),
      ownerUid: uid,
      createdAt: now,
      updatedAt: now,
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `employeeLeaves/${id}`);
  }
}

export async function updateEmployeeLeaveStatus(
  id: string,
  status: EmployeeLeave['status'],
  approvedBy?: string
): Promise<void> {
  try {
    await updateDoc(doc(db, 'employeeLeaves', id), {
      status,
      ...(status === 'Approved' && approvedBy?.trim()
        ? { approvedBy: approvedBy.trim().slice(0, 120) }
        : { approvedBy: deleteField() }),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `employeeLeaves/${id}`);
  }
}

export async function withdrawEmployeeLeaveSelf(id: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'employeeLeaves', id), {
      status: 'Cancelled',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `employeeLeaves/${id}`);
  }
}

// ==========================================
// EMPLOYEE MOBILE APP ACTIONS (GPS, CLAIMS, LOANS, CONFIG)
// ==========================================
export const DEFAULT_HR_MOBILE_CONFIG = {
  companyName: 'PowerSoft360-CRM',
  officeName: 'Head office',
  officeLat: 31.5204,
  officeLng: 74.3587,
  geofenceRadiusMeters: 150,
  defaultShiftStart: '09:00',
  defaultShiftEnd: '18:00',
  allowOfflinePunch: true,
};

export async function saveHrMobileConfig(
  uid: string,
  actorName: string,
  payload: {
    companyName: string;
    officeName: string;
    officeLat: number;
    officeLng: number;
    geofenceRadiusMeters: number;
    defaultShiftStart: string;
    defaultShiftEnd: string;
    allowOfflinePunch: boolean;
  },
  existingConfig?: HrMobileConfig | null
): Promise<void> {
  const ref = doc(db, 'hrMobileConfig', 'default');
  const now = serverTimestamp();
  try {
    if (existingConfig) {
      await updateDoc(ref, {
        companyName: payload.companyName.trim().slice(0, 120),
        officeName: payload.officeName.trim().slice(0, 100),
        officeLat: Number(payload.officeLat) || 0,
        officeLng: Number(payload.officeLng) || 0,
        geofenceRadiusMeters: Math.min(50000, Math.max(10, Number(payload.geofenceRadiusMeters) || 150)),
        defaultShiftStart: payload.defaultShiftStart.trim().slice(0, 10) || '09:00',
        defaultShiftEnd: payload.defaultShiftEnd.trim().slice(0, 10) || '18:00',
        allowOfflinePunch: Boolean(payload.allowOfflinePunch),
        updatedByUid: uid,
        updatedByName: actorName.trim().slice(0, 120) || 'Administrator',
        updatedAt: now,
      });
    } else {
      await setDoc(ref, {
        companyName: payload.companyName.trim().slice(0, 120),
        officeName: payload.officeName.trim().slice(0, 100),
        officeLat: Number(payload.officeLat) || 0,
        officeLng: Number(payload.officeLng) || 0,
        geofenceRadiusMeters: Math.min(50000, Math.max(10, Number(payload.geofenceRadiusMeters) || 150)),
        defaultShiftStart: payload.defaultShiftStart.trim().slice(0, 10) || '09:00',
        defaultShiftEnd: payload.defaultShiftEnd.trim().slice(0, 10) || '18:00',
        allowOfflinePunch: Boolean(payload.allowOfflinePunch),
        updatedByUid: uid,
        updatedByName: actorName.trim().slice(0, 120) || 'Administrator',
        ownerUid: uid,
        createdAt: now,
        updatedAt: now,
      });
    }
  } catch (err) {
    handleFirestoreError(err, existingConfig ? OperationType.UPDATE : OperationType.CREATE, 'hrMobileConfig/default');
  }
}

export async function submitMobilePunch(
  uid: string,
  payload: {
    action: 'in' | 'out';
    employee: Employee;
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
    offlineLogged: boolean;
    existingTodayLog?: AttendanceLog | null;
    shiftStart?: string;
  }
): Promise<string> {
  const empEmail = resolveEmployeeRecordWriteEmail(payload.employee);
  const syncedAtIso = new Date().toISOString();
  const cleanPunchOutReason = payload.punchOutReason?.trim().slice(0, 240) || '';

  // Compute late status if punching in after shiftStart + 15m grace
  const computeStatusForCheckIn = (): AttendanceLog['status'] => {
    const s = payload.shiftStart || payload.employee.shiftStart || '09:00';
    const [sh, sm] = s.split(':').map(Number);
    const [ch, cm] = payload.timeHHMM.split(':').map(Number);
    if (!Number.isNaN(sh) && !Number.isNaN(ch)) {
      const shiftMins = sh * 60 + (sm || 0);
      const checkMins = ch * 60 + (cm || 0);
      if (checkMins > shiftMins + 15) return 'Late';
    }
    return 'Present';
  };

  if (payload.action === 'out' && payload.existingTodayLog) {
    const existing = payload.existingTodayLog;
    let hoursWorked = existing.hoursWorked || 0;
    if (existing.punchInTimeIso) {
      const startMs = new Date(existing.punchInTimeIso).getTime();
      const endMs = new Date(payload.timeIso).getTime();
      if (!Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs > startMs) {
        hoursWorked = Number(Math.min(24, (endMs - startMs) / (1000 * 60 * 60)).toFixed(2));
      }
    } else if (existing.checkIn) {
      const [ih, im] = existing.checkIn.split(':').map(Number);
      const [oh, om] = payload.timeHHMM.split(':').map(Number);
      if (!Number.isNaN(ih) && !Number.isNaN(oh)) {
        const diffHrs = (oh * 60 + (om || 0) - (ih * 60 + (im || 0))) / 60;
        if (diffHrs > 0) hoursWorked = Number(Math.min(24, diffHrs).toFixed(2));
      }
    }
    const overtimeHours = Number(Math.min(16, Math.max(0, hoursWorked - 8)).toFixed(2));
    const status: AttendanceLog['status'] =
      hoursWorked > 0 && hoursWorked < 4 ? 'Half-Day' : existing.status || 'Present';

    try {
      await updateDoc(doc(db, 'attendance', existing.id), {
        checkOut: payload.timeHHMM.slice(0, 20),
        punchOutTimeIso: payload.timeIso.slice(0, 40),
        ...(typeof payload.lat === 'number' ? { punchOutLat: payload.lat } : {}),
        ...(typeof payload.lng === 'number' ? { punchOutLng: payload.lng } : {}),
        ...(typeof payload.distanceMeters === 'number'
          ? { punchOutDistanceMeters: Math.round(payload.distanceMeters) }
          : {}),
        ...(typeof payload.accuracyMeters === 'number'
          ? { punchOutAccuracyMeters: Math.round(payload.accuracyMeters) }
          : {}),
        punchOutLocationStatus: payload.locationStatus,
        ...(cleanPunchOutReason ? { punchOutReason: cleanPunchOutReason } : {}),
        hoursWorked,
        overtimeHours,
        status,
        offlineLogged: payload.offlineLogged,
        syncedAtIso,
      });
      return existing.id;
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `attendance/${existing.id}`);
    }
  }

  // Creating a fresh attendance punch doc (Punch In, or orphan Punch Out)
  const id = genId('attm');
  try {
    await setDoc(doc(db, 'attendance', id), {
      employeeId: payload.employee.id,
      employeeName: payload.employee.fullName.trim().slice(0, 120),
      ...(empEmail ? { employeeEmail: empEmail } : {}),
      date: payload.date.slice(0, 20),
      ...(payload.action === 'in'
        ? {
            checkIn: payload.timeHHMM.slice(0, 20),
            punchInTimeIso: payload.timeIso.slice(0, 40),
            ...(typeof payload.lat === 'number' ? { punchInLat: payload.lat } : {}),
            ...(typeof payload.lng === 'number' ? { punchInLng: payload.lng } : {}),
            ...(typeof payload.distanceMeters === 'number'
              ? { punchInDistanceMeters: Math.round(payload.distanceMeters) }
              : {}),
            ...(typeof payload.accuracyMeters === 'number'
              ? { punchInAccuracyMeters: Math.round(payload.accuracyMeters) }
              : {}),
            punchInLocationStatus: payload.locationStatus,
          }
        : {
            checkOut: payload.timeHHMM.slice(0, 20),
            punchOutTimeIso: payload.timeIso.slice(0, 40),
            ...(typeof payload.lat === 'number' ? { punchOutLat: payload.lat } : {}),
            ...(typeof payload.lng === 'number' ? { punchOutLng: payload.lng } : {}),
            ...(typeof payload.distanceMeters === 'number'
              ? { punchOutDistanceMeters: Math.round(payload.distanceMeters) }
              : {}),
            ...(typeof payload.accuracyMeters === 'number'
              ? { punchOutAccuracyMeters: Math.round(payload.accuracyMeters) }
              : {}),
            punchOutLocationStatus: payload.locationStatus,
            ...(cleanPunchOutReason ? { punchOutReason: cleanPunchOutReason } : {}),
          }),
      locationLabel: payload.locationLabel.slice(0, 120),
      offlineLogged: payload.offlineLogged,
      syncedAtIso,
      biometricTerminal: 'Mobile GPS App',
      verificationMethod: 'Mobile GPS',
      hoursWorked: 0,
      overtimeHours: 0,
      status: payload.action === 'in' ? computeStatusForCheckIn() : 'Present',
      ownerUid: uid,
      createdAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `attendance/${id}`);
  }
}

export async function updateEmployeeAvatarSelf(
  employeeId: string,
  avatarUrl: string
): Promise<void> {
  try {
    await updateDoc(doc(db, 'employees', employeeId), {
      avatarUrl: avatarUrl.slice(0, 35000),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `employees/${employeeId}`);
  }
}

export async function submitEmployeeClaim(
  uid: string,
  payload: {
    employee: Employee;
    title: string;
    claimDate: string;
    lines: EmployeeClaimLine[];
    receiptPhoto?: string;
    notes?: string;
    existingClaimsCount: number;
  }
): Promise<string> {
  const id = genId('clm');
  const now = serverTimestamp();
  const empEmail = resolveEmployeeRecordWriteEmail(payload.employee);
  const year = payload.claimDate.slice(0, 4) || String(new Date().getFullYear());
  const seq = String(payload.existingClaimsCount + 1).padStart(4, '0');
  const totalAmount = Number(
    payload.lines.reduce((s, l) => s + (Number(l.amount) || 0), 0).toFixed(2)
  );

  try {
    await setDoc(doc(db, 'employeeClaims', id), {
      claimNumber: `EXP-${year}-${seq}`,
      employeeId: payload.employee.id,
      employeeName: payload.employee.fullName.trim().slice(0, 120),
      ...(empEmail ? { employeeEmail: empEmail } : {}),
      title: payload.title.trim().slice(0, 140),
      claimDate: payload.claimDate.slice(0, 20),
      totalAmount,
      lines: payload.lines.slice(0, 20),
      ...(payload.receiptPhoto ? { receiptPhoto: payload.receiptPhoto.slice(0, 45000) } : {}),
      ...(payload.notes?.trim() ? { notes: payload.notes.trim().slice(0, 400) } : {}),
      status: 'Waiting',
      ownerUid: uid,
      createdAt: now,
      updatedAt: now,
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `employeeClaims/${id}`);
  }
}

export async function withdrawEmployeeClaim(claimId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'employeeClaims', claimId), {
      status: 'Withdrawn',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `employeeClaims/${claimId}`);
  }
}

export async function updateEmployeeClaimStatus(
  claimId: string,
  status: EmployeeClaim['status'],
  actorName: string
): Promise<void> {
  const nowIso = new Date().toISOString();
  const patch: Record<string, unknown> = {
    status,
    updatedAt: serverTimestamp(),
  };
  if (status === 'Approved') {
    patch.approvedBy = actorName.trim().slice(0, 120);
    patch.approvedAt = nowIso;
  } else if (status === 'Paid') {
    patch.approvedBy = actorName.trim().slice(0, 120);
    patch.paidAt = nowIso;
  }
  try {
    await updateDoc(doc(db, 'employeeClaims', claimId), patch);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `employeeClaims/${claimId}`);
  }
}

export async function requestEmployeeLoanFromMobile(
  uid: string,
  payload: {
    employee: Employee;
    loanType: EmployeeLoan['loanType'];
    principalAmount: number;
    monthlyInstallment: number;
    reason?: string;
  }
): Promise<string> {
  const id = genId('loan');
  const now = serverTimestamp();
  const empEmail = resolveEmployeeRecordWriteEmail(payload.employee);

  try {
    await setDoc(doc(db, 'employeeLoans', id), {
      employeeId: payload.employee.id,
      employeeName: payload.employee.fullName.trim().slice(0, 120),
      ...(empEmail ? { employeeEmail: empEmail } : {}),
      loanType: payload.loanType,
      principalAmount: Math.max(1, Number(payload.principalAmount) || 0),
      monthlyInstallment: Math.max(1, Number(payload.monthlyInstallment) || 0),
      remainingBalance: Math.max(1, Number(payload.principalAmount) || 0),
      issueDate: todayIso(),
      ...(payload.reason?.trim() ? { reason: payload.reason.trim().slice(0, 240) } : {}),
      status: 'Requested',
      ownerUid: uid,
      createdAt: now,
      updatedAt: now,
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `employeeLoans/${id}`);
  }
}

export async function approveAndDisburseRequestedLoan(
  uid: string,
  loan: EmployeeLoan,
  disbursedAccount: Account,
  accounts: Account[],
  loanAccount?: Account
): Promise<void> {
  const now = serverTimestamp();
  const jeId = genId('je');
  const advAccount =
    loanAccount ||
    (loan.loanAccountId ? accounts.find((a) => a.id === loan.loanAccountId) : undefined) ||
    accounts.find((a) => a.code === '01-001-0004') ||
    accounts.find((a) => a.name.includes('Advance'));

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'employeeLoans', loan.id), {
      status: 'Active',
      disbursedAccountId: disbursedAccount.id,
      ...(advAccount ? { loanAccountId: advAccount.id } : {}),
      updatedAt: now,
    });

    if (advAccount) {
      batch.set(doc(db, 'journalEntries', jeId), {
        entryNumber: `JE-LN-${Date.now().toString().slice(-5)}`,
        entryDate: todayIso(),
        description: `${loan.loanType} Approved & Disbursed — ${loan.employeeName}`,
        referenceType: 'LoanDisbursement',
        referenceId: loan.id,
        lines: [
          {
            accountId: advAccount.id,
            accountCode: advAccount.code,
            accountName: advAccount.name,
            debit: loan.principalAmount,
            credit: 0,
            memo: loan.loanType,
          },
          {
            accountId: disbursedAccount.id,
            accountCode: disbursedAccount.code,
            accountName: disbursedAccount.name,
            debit: 0,
            credit: loan.principalAmount,
            memo: 'Disbursement',
          },
        ],
        totalDebit: loan.principalAmount,
        totalCredit: loan.principalAmount,
        status: 'Posted',
        ownerUid: uid,
        createdAt: now,
      });
      batch.update(doc(db, 'accounts', advAccount.id), {
        balance: increment(loan.principalAmount),
        updatedAt: now,
      });
      batch.update(doc(db, 'accounts', disbursedAccount.id), {
        balance: increment(-loan.principalAmount),
        updatedAt: now,
      });
    }

    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `employeeLoans/${loan.id}`);
  }
}

export async function deleteEmployeeRecord(
  employeeId: string,
  cleanup?: {
    leaveAssignmentIds?: string[];
    pendingLeaveIds?: string[];
    draftPayrollIds?: string[];
    requestedLoanIds?: string[];
    waitingClaimIds?: string[];
  }
): Promise<void> {
  const targets: Array<[string, string]> = [];
  if (cleanup) {
    for (const id of cleanup.leaveAssignmentIds || []) targets.push(['leaveAssignments', id]);
    for (const id of cleanup.pendingLeaveIds || []) targets.push(['employeeLeaves', id]);
    for (const id of cleanup.draftPayrollIds || []) targets.push(['payrolls', id]);
    for (const id of cleanup.requestedLoanIds || []) targets.push(['employeeLoans', id]);
    for (const id of cleanup.waitingClaimIds || []) targets.push(['employeeClaims', id]);
  }
  targets.push(['employees', employeeId]);

  try {
    let batch = writeBatch(db);
    let ops = 0;
    for (const [col, docId] of targets) {
      batch.delete(doc(db, col, docId));
      ops++;
      if (ops >= 400) {
        await batch.commit();
        batch = writeBatch(db);
        ops = 0;
      }
    }
    if (ops > 0) {
      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `employees/${employeeId}`);
  }
}

// ==========================================
// PROPOSALS, MASTER DRAFTS & AGREEMENTS
// ==========================================

function sanitizeProposalLineItems(items: ProposalLineItem[]): ProposalLineItem[] {
  const valid = (Array.isArray(items) ? items : [])
    .slice(0, 25)
    .map((item, idx) => {
      const qty = Math.max(0.01, Number(item.qty) || 1);
      const unitPrice = Math.max(0, Number(item.unitPrice) || 0);
      const total = Number((qty * unitPrice).toFixed(2));
      return {
        id: (item.id || `li_${idx + 1}`).toString().slice(0, 48),
        title: (item.title || 'Scope Deliverable').trim().slice(0, 140),
        ...(item.description?.trim() ? { description: item.description.trim().slice(0, 320) } : {}),
        qty,
        unitPrice,
        total,
      };
    });

  if (valid.length === 0) {
    return [
      {
        id: 'li_1',
        title: 'Software Implementation & Deployment',
        qty: 1,
        unitPrice: 0,
        total: 0,
      },
    ];
  }
  return valid;
}

export function computeProposalFinancials(params: {
  lineItems: ProposalLineItem[];
  gstEnabled: boolean;
  gstRate: number;
  whtEnabled: boolean;
  whtRate: number;
  whtMode?: 'Add' | 'Deduct';
}): {
  lineItems: ProposalLineItem[];
  subtotal: number;
  gstRate: number;
  gstAmount: number;
  whtRate: number;
  whtAmount: number;
  whtMode: 'Add' | 'Deduct';
  totalAmount: number;
} {
  const cleanLines = sanitizeProposalLineItems(params.lineItems);
  const subtotal = Number(cleanLines.reduce((s, li) => s + li.total, 0).toFixed(2));
  const gstRate = params.gstEnabled ? Math.min(100, Math.max(0, Number(params.gstRate) || 0)) : 0;
  const gstAmount = params.gstEnabled ? Number(((subtotal * gstRate) / 100).toFixed(2)) : 0;
  const whtRate = params.whtEnabled ? Math.min(100, Math.max(0, Number(params.whtRate) || 0)) : 0;
  const whtAmount = params.whtEnabled ? Number(((subtotal * whtRate) / 100).toFixed(2)) : 0;
  const whtMode: 'Add' | 'Deduct' = params.whtMode === 'Add' ? 'Add' : 'Deduct';
  const rawTotal = subtotal + gstAmount + (whtMode === 'Add' ? whtAmount : -whtAmount);
  const totalAmount = Number(Math.max(0, rawTotal).toFixed(2));
  return {
    lineItems: cleanLines,
    subtotal,
    gstRate,
    gstAmount,
    whtRate,
    whtAmount,
    whtMode,
    totalAmount,
  };
}

export async function saveProposal(
  uid: string,
  actorName: string,
  payload: {
    id?: string;
    proposalNumber?: string;
    proposalType: ProposalType;
    title: string;
    proposalDate: string;
    validUntil: string;
    customerSource: 'existing' | 'manual';
    customerId?: string;
    customerName: string;
    customerAddress: string;
    customerEmail?: string;
    customerPhone?: string;
    contactPerson: string;
    contactDesignation?: string;
    customerLogoUrl?: string;
    existingProjectId?: string;
    existingProjectName?: string;
    sourceDraftId?: string;
    sourceDraftName?: string;
    scopeSummary: string;
    deliverables: string;
    deploymentTimeframe: string;
    estimatedStartDate?: string;
    estimatedGoLiveDate?: string;
    lineItems: ProposalLineItem[];
    gstEnabled: boolean;
    gstRate: number;
    whtEnabled: boolean;
    whtRate: number;
    whtMode?: 'Add' | 'Deduct';
    paymentTerms: string;
    termsAndConditions: string;
    showBankAccounts?: boolean;
    paymentBankAccounts?: InvoiceBankAccountInfo[];
    status: ProposalStatus;
    changeNote?: string;
    existingProposal?: Proposal | null;
  }
): Promise<{ id: string; proposalNumber: string; version: number }> {
  const id = payload.id || genId('prop');
  const now = serverTimestamp();
  const isEdit = Boolean(payload.id && payload.existingProposal);
  const propNum =
    payload.proposalNumber?.trim() ||
    payload.existingProposal?.proposalNumber ||
    `PROP-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 8999)}`;

  const calc = computeProposalFinancials({
    lineItems: payload.lineItems,
    gstEnabled: payload.gstEnabled,
    gstRate: payload.gstRate,
    whtEnabled: payload.whtEnabled,
    whtRate: payload.whtRate,
    whtMode: payload.whtMode,
  });

  const nextVersion = isEdit ? (payload.existingProposal?.currentVersion || 1) + 1 : 1;
  const cleanTitle = (payload.title || `${payload.proposalType} Proposal`).trim().slice(0, 160);
  const cleanCustomerName = (payload.customerName || 'Client Organization').trim().slice(0, 140);
  const cleanContactPerson = (payload.contactPerson || 'Authorized Representative').trim().slice(0, 120);
  const cleanTimeframe = (payload.deploymentTimeframe || '6 Weeks').trim().slice(0, 120);

  const snapshot: ProposalRevisionSnapshot = {
    version: nextVersion,
    savedAtIso: new Date().toISOString(),
    savedByUid: uid,
    savedByName: (actorName || 'Workspace User').trim().slice(0, 120),
    changeNote: (
      payload.changeNote?.trim() ||
      (isEdit ? `Updated proposal specification (v${nextVersion})` : 'Initial proposal created')
    ).slice(0, 200),
    proposalType: payload.proposalType,
    title: cleanTitle,
    customerName: cleanCustomerName,
    contactPerson: cleanContactPerson,
    ...(payload.contactDesignation?.trim()
      ? { contactDesignation: payload.contactDesignation.trim().slice(0, 80) }
      : {}),
    deploymentTimeframe: cleanTimeframe,
    subtotal: calc.subtotal,
    gstEnabled: Boolean(payload.gstEnabled),
    gstRate: calc.gstRate,
    gstAmount: calc.gstAmount,
    whtEnabled: Boolean(payload.whtEnabled),
    whtRate: calc.whtRate,
    whtAmount: calc.whtAmount,
    whtMode: calc.whtMode,
    totalAmount: calc.totalAmount,
    status: payload.status,
    scopeSummary: (payload.scopeSummary || '').trim().slice(0, 4000),
    deliverables: (payload.deliverables || '').trim().slice(0, 4000),
    paymentTerms: (payload.paymentTerms || '').trim().slice(0, 2500),
    termsAndConditions: (payload.termsAndConditions || '').trim().slice(0, 4000),
    lineItems: calc.lineItems,
  };

  const prevRevisions = Array.isArray(payload.existingProposal?.revisions)
    ? payload.existingProposal!.revisions
    : [];
  const nextRevisions = [...prevRevisions, snapshot].slice(-25);

  const bankAccountsClean = sanitizePaymentBankAccounts(payload.paymentBankAccounts);
  const showBanks = payload.showBankAccounts ?? bankAccountsClean.length > 0;

  const docData: Record<string, unknown> = {
    proposalNumber: propNum.slice(0, 40),
    proposalType: payload.proposalType,
    title: cleanTitle,
    proposalDate: (payload.proposalDate || todayIso()).slice(0, 20),
    validUntil: (payload.validUntil || todayIso()).slice(0, 20),
    customerSource: payload.customerSource,
    customerName: cleanCustomerName,
    customerAddress: (payload.customerAddress || '').trim().slice(0, 300),
    contactPerson: cleanContactPerson,
    scopeSummary: (payload.scopeSummary || '').trim().slice(0, 4000),
    deliverables: (payload.deliverables || '').trim().slice(0, 4000),
    deploymentTimeframe: cleanTimeframe,
    lineItems: calc.lineItems,
    subtotal: calc.subtotal,
    gstEnabled: Boolean(payload.gstEnabled),
    gstRate: calc.gstRate,
    gstAmount: calc.gstAmount,
    whtEnabled: Boolean(payload.whtEnabled),
    whtRate: calc.whtRate,
    whtAmount: calc.whtAmount,
    whtMode: calc.whtMode,
    totalAmount: calc.totalAmount,
    paymentTerms: (payload.paymentTerms || '').trim().slice(0, 2500),
    termsAndConditions: (payload.termsAndConditions || '').trim().slice(0, 4000),
    showBankAccounts: showBanks,
    currentVersion: nextVersion,
    revisions: nextRevisions,
    status: payload.status,
    updatedAt: now,
  };

  if (bankAccountsClean.length > 0) docData.paymentBankAccounts = bankAccountsClean;
  else if (isEdit) docData.paymentBankAccounts = deleteField();

  const setOrClear = (key: string, val?: string) => {
    const clean = val?.trim();
    if (clean) docData[key] = clean;
    else if (isEdit) docData[key] = deleteField();
  };

  setOrClear('customerId', payload.customerSource === 'existing' ? payload.customerId : undefined);
  setOrClear('customerEmail', payload.customerEmail?.slice(0, 180));
  setOrClear('customerPhone', payload.customerPhone?.slice(0, 40));
  setOrClear('contactDesignation', payload.contactDesignation?.slice(0, 80));
  setOrClear('customerLogoUrl', payload.customerLogoUrl?.slice(0, 35000));
  setOrClear('existingProjectId', payload.proposalType === 'Application Extension' ? payload.existingProjectId : undefined);
  setOrClear('existingProjectName', payload.proposalType === 'Application Extension' ? payload.existingProjectName?.slice(0, 140) : undefined);
  setOrClear('sourceDraftId', payload.sourceDraftId);
  setOrClear('sourceDraftName', payload.sourceDraftName?.slice(0, 120));
  setOrClear('estimatedStartDate', payload.estimatedStartDate?.slice(0, 20));
  setOrClear('estimatedGoLiveDate', payload.estimatedGoLiveDate?.slice(0, 20));

  if (payload.status === 'Approved') {
    docData.approvedAt = payload.existingProposal?.approvedAt || new Date().toISOString();
    docData.approvedByName = (payload.existingProposal?.approvedByName || actorName || 'Workspace Admin').slice(0, 120);
  }

  try {
    if (isEdit) {
      await updateDoc(doc(db, 'proposals', id), docData);
    } else {
      await setDoc(doc(db, 'proposals', id), {
        ...docData,
        ownerUid: uid,
        createdAt: now,
      });
    }
    return { id, proposalNumber: propNum, version: nextVersion };
  } catch (err) {
    handleFirestoreError(err, isEdit ? OperationType.UPDATE : OperationType.CREATE, `proposals/${id}`);
  }
}

export async function updateProposalStatus(
  proposalId: string,
  status: ProposalStatus,
  actorName?: string
): Promise<void> {
  const updates: Record<string, unknown> = {
    status,
    updatedAt: serverTimestamp(),
  };
  if (status === 'Approved') {
    updates.approvedAt = new Date().toISOString();
    updates.approvedByName = (actorName || 'Authorized Approver').trim().slice(0, 120);
  }
  try {
    await updateDoc(doc(db, 'proposals', proposalId), updates);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `proposals/${proposalId}`);
  }
}

export async function convertProposalToAgreement(
  uid: string,
  proposal: Proposal,
  options: {
    agreementNumber?: string;
    agreementDate?: string;
    effectiveDate?: string;
    legalClauses: string;
    companySignerName: string;
    companySignerTitle: string;
    clientSignerName: string;
    clientSignerDesignation?: string;
  }
): Promise<{ agreementId: string; agreementNumber: string }> {
  const agreementId = genId('agr');
  const agreementNumber =
    options.agreementNumber?.trim() ||
    `AGR-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 8999)}`;
  const now = serverTimestamp();

  const agrData: Record<string, unknown> = {
    agreementNumber: agreementNumber.slice(0, 40),
    proposalId: proposal.id,
    proposalNumber: proposal.proposalNumber,
    proposalVersion: proposal.currentVersion,
    proposalType: proposal.proposalType,
    title: proposal.title,
    agreementDate: (options.agreementDate || todayIso()).slice(0, 20),
    effectiveDate: (options.effectiveDate || todayIso()).slice(0, 20),
    customerSource: proposal.customerSource,
    customerName: proposal.customerName,
    customerAddress: proposal.customerAddress || '',
    contactPerson: proposal.contactPerson,
    scopeSummary: proposal.scopeSummary,
    deliverables: proposal.deliverables,
    deploymentTimeframe: proposal.deploymentTimeframe,
    lineItems: sanitizeProposalLineItems(proposal.lineItems),
    subtotal: proposal.subtotal,
    gstEnabled: Boolean(proposal.gstEnabled),
    gstRate: proposal.gstRate,
    gstAmount: proposal.gstAmount,
    whtEnabled: Boolean(proposal.whtEnabled),
    whtRate: proposal.whtRate,
    whtAmount: proposal.whtAmount,
    whtMode: proposal.whtMode === 'Add' ? 'Add' : 'Deduct',
    totalAmount: proposal.totalAmount,
    paymentTerms: proposal.paymentTerms,
    termsAndConditions: proposal.termsAndConditions,
    legalClauses: (options.legalClauses || '').trim().slice(0, 5000),
    showBankAccounts: Boolean(proposal.showBankAccounts),
    companySignerName: (options.companySignerName || 'Authorized Director').trim().slice(0, 120),
    companySignerTitle: (options.companySignerTitle || 'Managing Director').trim().slice(0, 120),
    clientSignerName: (options.clientSignerName || proposal.contactPerson).trim().slice(0, 120),
    status: 'Pending Signature' as AgreementStatus,
    ownerUid: uid,
    createdAt: now,
    updatedAt: now,
  };

  if (proposal.customerId) agrData.customerId = proposal.customerId;
  if (proposal.customerEmail) agrData.customerEmail = proposal.customerEmail;
  if (proposal.customerPhone) agrData.customerPhone = proposal.customerPhone;
  if (proposal.contactDesignation) agrData.contactDesignation = proposal.contactDesignation;
  if (proposal.customerLogoUrl) agrData.customerLogoUrl = proposal.customerLogoUrl;
  if (proposal.existingProjectId) agrData.existingProjectId = proposal.existingProjectId;
  if (proposal.existingProjectName) agrData.existingProjectName = proposal.existingProjectName;
  if (proposal.paymentBankAccounts && proposal.paymentBankAccounts.length > 0) {
    agrData.paymentBankAccounts = sanitizePaymentBankAccounts(proposal.paymentBankAccounts);
  }
  if (options.clientSignerDesignation?.trim()) {
    agrData.clientSignerDesignation = options.clientSignerDesignation.trim().slice(0, 80);
  }

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'agreements', agreementId), agrData);
    batch.update(doc(db, 'proposals', proposal.id), {
      status: 'Converted',
      agreementId,
      agreementNumber: agreementNumber.slice(0, 40),
      updatedAt: now,
    });
    await batch.commit();
    return { agreementId, agreementNumber };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `agreements/${agreementId}`);
  }
}

export async function saveProposalDraft(
  uid: string,
  actorName: string,
  payload: {
    id?: string;
    draftName: string;
    proposalType: ProposalType;
    versionLabel: string;
    titleTemplate: string;
    scopeSummary: string;
    deliverables: string;
    deploymentTimeframe: string;
    paymentTerms: string;
    termsAndConditions: string;
    agreementLegalClauses: string;
    defaultLineItems: ProposalLineItem[];
    defaultGstEnabled: boolean;
    defaultGstRate: number;
    defaultWhtEnabled: boolean;
    defaultWhtRate: number;
    isDefault?: boolean;
  }
): Promise<string> {
  const id = payload.id || genId('pdraft');
  const now = serverTimestamp();
  const cleanLines = sanitizeProposalLineItems(payload.defaultLineItems);

  const data: Record<string, unknown> = {
    draftName: (payload.draftName || 'Custom Proposal Draft').trim().slice(0, 120),
    proposalType: payload.proposalType,
    versionLabel: (payload.versionLabel || 'v1.0 Latest').trim().slice(0, 40),
    titleTemplate: (payload.titleTemplate || `${payload.proposalType} Proposal`).trim().slice(0, 160),
    scopeSummary: (payload.scopeSummary || '').trim().slice(0, 4000),
    deliverables: (payload.deliverables || '').trim().slice(0, 4000),
    deploymentTimeframe: (payload.deploymentTimeframe || '6 Weeks').trim().slice(0, 120),
    paymentTerms: (payload.paymentTerms || '').trim().slice(0, 2500),
    termsAndConditions: (payload.termsAndConditions || '').trim().slice(0, 4000),
    agreementLegalClauses: (payload.agreementLegalClauses || '').trim().slice(0, 5000),
    defaultLineItems: cleanLines,
    defaultGstEnabled: Boolean(payload.defaultGstEnabled),
    defaultGstRate: Math.min(100, Math.max(0, Number(payload.defaultGstRate) || 0)),
    defaultWhtEnabled: Boolean(payload.defaultWhtEnabled),
    defaultWhtRate: Math.min(100, Math.max(0, Number(payload.defaultWhtRate) || 0)),
    isDefault: Boolean(payload.isDefault),
    updatedByName: (actorName || 'Workspace User').trim().slice(0, 120),
    updatedAt: now,
  };

  try {
    if (payload.id) {
      await updateDoc(doc(db, 'proposalDrafts', id), data);
    } else {
      await setDoc(doc(db, 'proposalDrafts', id), {
        ...data,
        ownerUid: uid,
        createdAt: now,
      });
    }
    return id;
  } catch (err) {
    handleFirestoreError(err, payload.id ? OperationType.UPDATE : OperationType.CREATE, `proposalDrafts/${id}`);
  }
}

export async function deleteProposalDraft(draftId: string): Promise<void> {
  await deleteRecord('proposalDrafts', draftId);
}

export async function updateAgreementStatus(
  agreementId: string,
  status: AgreementStatus,
  updates?: {
    companySignerName?: string;
    companySignerTitle?: string;
    clientSignerName?: string;
    clientSignerDesignation?: string;
  }
): Promise<void> {
  const docUpdates: Record<string, unknown> = {
    status,
    updatedAt: serverTimestamp(),
  };
  if (updates?.companySignerName?.trim()) docUpdates.companySignerName = updates.companySignerName.trim().slice(0, 120);
  if (updates?.companySignerTitle?.trim()) docUpdates.companySignerTitle = updates.companySignerTitle.trim().slice(0, 120);
  if (updates?.clientSignerName?.trim()) docUpdates.clientSignerName = updates.clientSignerName.trim().slice(0, 120);
  if (updates?.clientSignerDesignation !== undefined) {
    docUpdates.clientSignerDesignation = updates.clientSignerDesignation.trim()
      ? updates.clientSignerDesignation.trim().slice(0, 80)
      : deleteField();
  }
  try {
    await updateDoc(doc(db, 'agreements', agreementId), docUpdates);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `agreements/${agreementId}`);
  }
}

async function ensureCustomerCoaAccountForAgreement(
  uid: string,
  agreement: Agreement,
  accounts: Account[]
): Promise<{ customerId: string; customerName: string }> {
  if (agreement.customerId && accounts.some((a) => a.id === agreement.customerId)) {
    return { customerId: agreement.customerId, customerName: agreement.customerName };
  }
  const byName = accounts.find(
    (a) =>
      a.level === 3 &&
      a.subType === 'Customer' &&
      a.name.trim().toLowerCase() === agreement.customerName.trim().toLowerCase()
  );
  if (byName) {
    return { customerId: byName.id, customerName: byName.name };
  }

  const parentAcc =
    accounts.find((a) => a.id === 'coa_01_002_0000') ||
    accounts.find((a) => a.level === 2 && a.code === '01-002-0000') ||
    accounts.find((a) => a.level === 2 && a.name.toLowerCase().includes('customer')) ||
    accounts.find((a) => a.level === 2);

  const code = suggestNextAccountCode(accounts, 3, parentAcc?.id || '');
  const newCustomerId = await saveChartAccount(uid, {
    code,
    name: agreement.customerName,
    level: 3,
    accountType: parentAcc?.accountType || 'Asset',
    subType: 'Customer',
    parentId: parentAcc?.id || 'coa_01_002_0000',
    openingBalance: 0,
    contactPerson: agreement.contactPerson,
    contactDesignation: agreement.contactDesignation,
    logoUrl: agreement.customerLogoUrl,
    email: agreement.customerEmail || 'billing@client.pk',
    mobile: agreement.customerPhone || '+92-300-0000000',
    phone: agreement.customerPhone,
    address: agreement.customerAddress,
    customerStatus: 'Active',
  });
  return { customerId: newCustomerId, customerName: agreement.customerName };
}

export async function createProjectFromAgreement(
  uid: string,
  agreement: Agreement,
  accounts: Account[],
  existingProjects: Project[]
): Promise<{ projectId: string; customerId: string }> {
  const { customerId, customerName } = await ensureCustomerCoaAccountForAgreement(uid, agreement, accounts);
  const mappedType: ProjectType =
    agreement.proposalType === 'Desktop Application'
      ? 'Desktop'
      : agreement.proposalType === 'Cloud Application'
      ? 'Cloud'
      : 'Hybrid';
  const code = `PRJ-AGR-${String(existingProjects.length + 1).padStart(3, '0')}`;
  const projectId = await saveProject(uid, {
    customerId,
    customerName,
    code,
    name: agreement.title,
    projectType: mappedType,
    supportModel: 'Managed Cloud Retainer',
    supportMonthlyFee: 0,
    slaResponseHours: 8,
    contractValue: agreement.totalAmount,
    startDate: agreement.effectiveDate || todayIso(),
    status: 'Planning',
    progress: 0,
    description: `${agreement.proposalType} (${agreement.agreementNumber}) · Timeframe: ${agreement.deploymentTimeframe}`.slice(0, 500),
  });

  try {
    await updateDoc(doc(db, 'agreements', agreement.id), {
      customerId,
      linkedProjectId: projectId,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `agreements/${agreement.id}`);
  }
  return { projectId, customerId };
}

export async function createAdvanceInvoiceFromAgreement(
  uid: string,
  agreement: Agreement,
  accounts: Account[],
  options: {
    advancePercentage: number;
    dueDate: string;
    invoiceNumber?: string;
  }
): Promise<{ invoiceNumber: string; customerId: string }> {
  const { customerId, customerName } = await ensureCustomerCoaAccountForAgreement(uid, agreement, accounts);
  const pct = Math.min(100, Math.max(1, Number(options.advancePercentage) || 50));
  const factor = pct / 100;

  const lineItems: InvoiceLineItem[] = agreement.lineItems.slice(0, 25).map((li) => ({
    serviceType: 'Visit',
    description: `${li.title} (${pct}% Advance — ${agreement.agreementNumber})`.slice(0, 200),
    qty: 1,
    unitPrice: Number((li.total * factor).toFixed(2)),
    total: Number((li.total * factor).toFixed(2)),
  }));

  const invNumber = await createInvoice(
    uid,
    {
      invoiceNumber: options.invoiceNumber,
      customerId,
      customerName,
      projectId: agreement.linkedProjectId || agreement.existingProjectId,
      issueDate: todayIso(),
      dueDate: options.dueDate || todayIso(),
      lineItems,
      includePreviousBalance: false,
      previousBalanceAmount: 0,
      discountType: 'Fixed',
      discountValue: 0,
      taxRate: agreement.gstEnabled ? agreement.gstRate : 0,
      showBankAccounts: agreement.showBankAccounts,
      paymentBankAccounts: agreement.paymentBankAccounts,
      agreementDescription: agreement.legalClauses.slice(0, 2500),
      termsAndConditions: agreement.paymentTerms.slice(0, 2500),
      notes: `Advance Invoice (${pct}%) generated from Agreement ${agreement.agreementNumber} (${agreement.proposalNumber}).`,
      status: 'Draft',
      postToLedger: false,
    },
    accounts
  );

  try {
    await updateDoc(doc(db, 'agreements', agreement.id), {
      customerId,
      linkedInvoiceId: invNumber,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `agreements/${agreement.id}`);
  }
  return { invoiceNumber: invNumber, customerId };
}

export async function saveTodoItem(
  uid: string,
  payload: {
    id?: string;
    title: string;
    notes?: string;
    taskType?: string;
    priority: TodoPriority;
    category: TodoCategory;
    status: TodoStatus;
    dueDate: string;
    dueTime?: string;
    notifyEnabled: boolean;
    notifyBeforeMinutes: number;
    assignedEmployeeId?: string;
    assignedEmployeeCode?: string;
    assignedToName?: string;
    assignedToUsername?: string;
    linkedInvoiceId?: string;
    linkedInvoiceNumber?: string;
    linkedCustomerId?: string;
    linkedCustomerName?: string;
    linkedProjectId?: string;
    linkedProjectName?: string;
    createdByName?: string;
    resetNotificationTrigger?: boolean;
  }
): Promise<string> {
  const id = payload.id || genId('todo');
  const now = serverTimestamp();
  const cleanTitle = payload.title.trim().slice(0, 160);
  if (!cleanTitle) {
    throw new Error('Task title is required.');
  }
  const cleanDueDate = (payload.dueDate || todayIso()).trim().slice(0, 20);
  const cleanDueTime =
    payload.dueTime && /^\d{2}:\d{2}$/.test(payload.dueTime.trim())
      ? payload.dueTime.trim()
      : undefined;
  const mins = Math.min(10080, Math.max(0, Number(payload.notifyBeforeMinutes) || 0));
  const computedNotifyAtIso = payload.notifyEnabled
    ? computeTodoNotifyAtIso(cleanDueDate, cleanDueTime, mins)
    : undefined;

  const baseDoc: Record<string, unknown> = {
    title: cleanTitle,
    taskType: (payload.taskType?.trim() || 'No type').slice(0, 64),
    priority: payload.priority,
    category: payload.category,
    status: payload.status,
    dueDate: cleanDueDate,
    notifyEnabled: Boolean(payload.notifyEnabled),
    notifyBeforeMinutes: mins,
    updatedAt: now,
  };

  if (payload.notes?.trim()) {
    baseDoc.notes = payload.notes.trim().slice(0, 1000);
  } else if (payload.id) {
    baseDoc.notes = deleteField();
  }

  if (cleanDueTime) {
    baseDoc.dueTime = cleanDueTime;
  } else if (payload.id) {
    baseDoc.dueTime = deleteField();
  }

  if (computedNotifyAtIso) {
    baseDoc.notifyAtIso = computedNotifyAtIso;
  } else if (payload.id) {
    baseDoc.notifyAtIso = deleteField();
  }

  if (payload.resetNotificationTrigger && payload.id) {
    baseDoc.notifiedAt = deleteField();
    baseDoc.snoozedUntilIso = deleteField();
  }

  if (payload.assignedEmployeeId?.trim()) {
    baseDoc.assignedEmployeeId = payload.assignedEmployeeId.trim().slice(0, 128);
  } else if (payload.id) {
    baseDoc.assignedEmployeeId = deleteField();
  }

  if (payload.assignedEmployeeCode?.trim()) {
    baseDoc.assignedEmployeeCode = payload.assignedEmployeeCode.trim().slice(0, 32);
  } else if (payload.id) {
    baseDoc.assignedEmployeeCode = deleteField();
  }

  if (payload.assignedToName?.trim()) {
    baseDoc.assignedToName = payload.assignedToName.trim().slice(0, 100);
  } else if (payload.id) {
    baseDoc.assignedToName = deleteField();
  }

  if (payload.assignedToUsername?.trim()) {
    baseDoc.assignedToUsername = payload.assignedToUsername.trim().slice(0, 64);
  } else if (payload.id) {
    baseDoc.assignedToUsername = deleteField();
  }

  if (payload.linkedInvoiceId?.trim()) {
    baseDoc.linkedInvoiceId = payload.linkedInvoiceId.trim().slice(0, 128);
  } else if (payload.id) {
    baseDoc.linkedInvoiceId = deleteField();
  }

  if (payload.linkedInvoiceNumber?.trim()) {
    baseDoc.linkedInvoiceNumber = payload.linkedInvoiceNumber.trim().slice(0, 40);
  } else if (payload.id) {
    baseDoc.linkedInvoiceNumber = deleteField();
  }

  if (payload.linkedCustomerId?.trim()) {
    baseDoc.linkedCustomerId = payload.linkedCustomerId.trim().slice(0, 128);
  } else if (payload.id) {
    baseDoc.linkedCustomerId = deleteField();
  }

  if (payload.linkedCustomerName?.trim()) {
    baseDoc.linkedCustomerName = payload.linkedCustomerName.trim().slice(0, 140);
  } else if (payload.id) {
    baseDoc.linkedCustomerName = deleteField();
  }

  if (payload.linkedProjectId?.trim()) {
    baseDoc.linkedProjectId = payload.linkedProjectId.trim().slice(0, 128);
  } else if (payload.id) {
    baseDoc.linkedProjectId = deleteField();
  }

  if (payload.linkedProjectName?.trim()) {
    baseDoc.linkedProjectName = payload.linkedProjectName.trim().slice(0, 140);
  } else if (payload.id) {
    baseDoc.linkedProjectName = deleteField();
  }

  if (payload.status === 'Completed') {
    baseDoc.completedAt = new Date().toISOString();
  } else if (payload.id) {
    baseDoc.completedAt = deleteField();
  }

  try {
    if (payload.id) {
      await updateDoc(doc(db, 'todos', id), baseDoc);
    } else {
      await setDoc(doc(db, 'todos', id), {
        ...baseDoc,
        ...(payload.createdByName?.trim()
          ? { createdByName: payload.createdByName.trim().slice(0, 100) }
          : {}),
        ownerUid: uid,
        createdAt: now,
      });
    }
    return id;
  } catch (err) {
    handleFirestoreError(err, payload.id ? OperationType.UPDATE : OperationType.CREATE, `todos/${id}`);
  }
}

export async function toggleTodoStatus(todo: TodoItem, nextStatus: TodoStatus): Promise<void> {
  try {
    await updateDoc(doc(db, 'todos', todo.id), {
      status: nextStatus,
      completedAt: nextStatus === 'Completed' ? new Date().toISOString() : deleteField(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `todos/${todo.id}`);
  }
}

export async function markTodoNotified(todoId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'todos', todoId), {
      notifiedAt: new Date().toISOString(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `todos/${todoId}`);
  }
}

export async function snoozeTodoNotification(todoId: string, snoozeMinutes: number): Promise<void> {
  const target = new Date();
  target.setMinutes(target.getMinutes() + Math.max(5, snoozeMinutes));
  try {
    await updateDoc(doc(db, 'todos', todoId), {
      snoozedUntilIso: target.toISOString(),
      notifiedAt: deleteField(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `todos/${todoId}`);
  }
}

export async function deleteTodoItem(todoId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'todos', todoId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `todos/${todoId}`);
  }
}

// ==========================================
// 11. OMNICHANNEL INBOX & CHAT HISTORY IMPORT
// ==========================================

export interface ImportChatHistoryResult {
  conversationsCreated: number;
  conversationsUpdated: number;
  messagesImported: number;
  duplicatesSkipped: number;
  firstConversationId?: string;
}

export async function importChatHistoryBatch(
  uid: string,
  parsedConversations: ParsedConversationImport[],
  existingConversations: ChatConversation[],
  customers: Customer[]
): Promise<ImportChatHistoryResult> {
  let conversationsCreated = 0;
  let conversationsUpdated = 0;
  let messagesImported = 0;
  let duplicatesSkipped = 0;
  let firstConversationId: string | undefined;

  const now = serverTimestamp();

  try {
    for (const item of parsedConversations) {
      if (item.messages.length === 0) continue;

      const normPhone = normalizePhoneDigits(item.contactPhone);
      const matchedExisting = existingConversations.find(
        (c) =>
          c.channel === item.channel &&
          (c.externalThreadId === item.externalThreadId ||
            (normPhone && normalizePhoneDigits(c.contactPhone) === normPhone))
      );

      const convId = matchedExisting
        ? matchedExisting.id
        : `conv_${stableHashId(`${item.channel}:${item.externalThreadId}`)}`;
      if (!firstConversationId) firstConversationId = convId;

      const existingMsgIds = new Set<string>();
      if (matchedExisting) {
        const existingSnap = await getDocs(collection(db, 'conversations', convId, 'messages'));
        existingSnap.forEach((d) => {
          existingMsgIds.add(d.id);
          const extId = d.data()?.externalMessageId;
          if (typeof extId === 'string' && extId) {
            existingMsgIds.add(extId);
          }
        });
      }

      const newMessages: typeof item.messages = [];
      const seenBatchIds = new Set<string>();
      for (const msg of item.messages) {
        const docId = `msg_${stableHashId(`${convId}:${msg.externalMessageId}`)}`;
        if (existingMsgIds.has(docId) || existingMsgIds.has(msg.externalMessageId) || seenBatchIds.has(docId)) {
          duplicatesSkipped++;
          continue;
        }
        seenBatchIds.add(docId);
        newMessages.push(msg);
      }

      const sortedItemMsgs = [...item.messages].sort((a, b) => a.sentAtIso.localeCompare(b.sentAtIso));
      const latestImported = sortedItemMsgs[sortedItemMsgs.length - 1];
      const latestInboundImported = [...sortedItemMsgs]
        .reverse()
        .find((m) => m.direction === 'inbound');

      const shouldUseImportedAsLatest =
        !matchedExisting ||
        !matchedExisting.lastMessageAt ||
        latestImported.sentAtIso >= matchedExisting.lastMessageAt;

      const lastMessageText = (
        shouldUseImportedAsLatest ? latestImported.body : matchedExisting.lastMessageText
      )
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 500) || '(Message)';
      const lastMessageAt = (
        shouldUseImportedAsLatest ? latestImported.sentAtIso : matchedExisting.lastMessageAt
      ).slice(0, 40);
      const lastInboundAt =
        latestInboundImported &&
        (!matchedExisting?.lastInboundAt || latestInboundImported.sentAtIso >= matchedExisting.lastInboundAt)
          ? latestInboundImported.sentAtIso.slice(0, 40)
          : matchedExisting?.lastInboundAt;

      const validCustomer =
        (matchedExisting?.customerId
          ? customers.find((c) => c.id === matchedExisting.customerId)
          : undefined) ||
        (item.matchedCustomerId ? customers.find((c) => c.id === item.matchedCustomerId) : undefined);

      const nextCount = (matchedExisting?.messageCount || 0) + newMessages.length;

      let batch = writeBatch(db);
      let ops = 0;

      const convRef = doc(db, 'conversations', convId);
      if (matchedExisting) {
        const updatePayload: Record<string, unknown> = {
          contactName: (matchedExisting.contactName || item.contactName).slice(0, 140),
          ...(item.contactPhone && !matchedExisting.contactPhone
            ? { contactPhone: item.contactPhone.slice(0, 40) }
            : {}),
          ...(item.contactHandle && !matchedExisting.contactHandle
            ? { contactHandle: item.contactHandle.slice(0, 120) }
            : {}),
          ...(validCustomer && !matchedExisting.customerId
            ? {
                customerId: validCustomer.id,
                customerName: validCustomer.companyName.slice(0, 140),
              }
            : {}),
          messageCount: nextCount,
          lastMessageText,
          lastMessageAt,
          ...(lastInboundAt ? { lastInboundAt } : {}),
          importSource: item.importSource.slice(0, 120),
          updatedAt: now,
        };
        batch.update(convRef, updatePayload);
        conversationsUpdated++;
      } else {
        const createPayload: Record<string, unknown> = {
          channel: item.channel,
          externalThreadId: item.externalThreadId.slice(0, 160),
          contactName: item.contactName.slice(0, 140),
          ...(item.contactPhone ? { contactPhone: item.contactPhone.slice(0, 40) } : {}),
          ...(item.contactHandle ? { contactHandle: item.contactHandle.slice(0, 120) } : {}),
          ...(validCustomer
            ? {
                customerId: validCustomer.id,
                customerName: validCustomer.companyName.slice(0, 140),
              }
            : {}),
          status: 'Open' as ConversationStatus,
          unreadCount: 0,
          messageCount: newMessages.length,
          lastMessageText,
          lastMessageAt,
          ...(lastInboundAt ? { lastInboundAt } : {}),
          importSource: item.importSource.slice(0, 120),
          ownerUid: uid,
          createdAt: now,
          updatedAt: now,
        };
        batch.set(convRef, createPayload);
        conversationsCreated++;
      }
      ops++;

      for (const msg of newMessages) {
        const msgId = `msg_${stableHashId(`${convId}:${msg.externalMessageId}`)}`;
        const msgRef = doc(db, 'conversations', convId, 'messages', msgId);
        batch.set(msgRef, {
          conversationId: convId,
          channel: item.channel,
          externalMessageId: msg.externalMessageId.slice(0, 160),
          direction: msg.direction,
          senderName: msg.senderName.slice(0, 140),
          body: msg.body.slice(0, 4000),
          messageType: msg.messageType,
          ...(msg.mediaCaption ? { mediaCaption: msg.mediaCaption.slice(0, 400) } : {}),
          source: 'imported_history',
          sentAtIso: msg.sentAtIso.slice(0, 40),
          ownerUid: uid,
          createdAt: now,
        });
        messagesImported++;
        ops++;

        if (ops >= 400) {
          await batch.commit();
          batch = writeBatch(db);
          ops = 0;
        }
      }

      if (ops > 0) {
        await batch.commit();
      }
    }

    return {
      conversationsCreated,
      conversationsUpdated,
      messagesImported,
      duplicatesSkipped,
      firstConversationId,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'conversations');
    return {
      conversationsCreated: 0,
      conversationsUpdated: 0,
      messagesImported: 0,
      duplicatesSkipped: 0,
    };
  }
}

export async function sendManualChatMessage(
  uid: string,
  conversation: ChatConversation,
  payload: {
    body: string;
    senderName: string;
    direction?: ChatMessageDirection;
  }
): Promise<string> {
  const cleanBody = payload.body.trim().slice(0, 4000);
  if (!cleanBody) {
    throw new Error('Message text cannot be empty.');
  }
  const msgId = genId('msg');
  const now = serverTimestamp();
  const sentAtIso = new Date().toISOString();
  const direction: ChatMessageDirection = payload.direction || 'outbound';

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'conversations', conversation.id, 'messages', msgId), {
      conversationId: conversation.id,
      channel: conversation.channel,
      externalMessageId: msgId,
      direction,
      senderName: (payload.senderName.trim() || 'CRM Staff').slice(0, 140),
      body: cleanBody,
      messageType: 'text',
      source: 'manual_crm',
      sentAtIso,
      ownerUid: uid,
      createdAt: now,
    });

    batch.update(doc(db, 'conversations', conversation.id), {
      messageCount: Math.max(0, (conversation.messageCount || 0) + 1),
      lastMessageText: cleanBody.replace(/\s+/g, ' ').slice(0, 500),
      lastMessageAt: sentAtIso,
      unreadCount: direction === 'inbound' ? Math.max(0, (conversation.unreadCount || 0) + 1) : 0,
      ...(direction === 'inbound' ? { lastInboundAt: sentAtIso } : {}),
      updatedAt: now,
    });

    await batch.commit();
    return msgId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `conversations/${conversation.id}/messages/${msgId}`);
    return msgId;
  }
}

export async function updateChatConversation(
  conversationId: string,
  updates: {
    status?: ConversationStatus;
    unreadCount?: number;
    customerId?: string | null;
    customerName?: string | null;
    assignedStaffUid?: string | null;
    assignedStaffName?: string | null;
  }
): Promise<void> {
  const payload: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };

  if (updates.status) {
    payload.status = updates.status;
  }
  if (typeof updates.unreadCount === 'number') {
    payload.unreadCount = Math.max(0, Math.round(updates.unreadCount));
  }
  if (updates.customerId === null) {
    payload.customerId = deleteField();
    payload.customerName = deleteField();
  } else if (updates.customerId) {
    payload.customerId = updates.customerId.slice(0, 128);
    if (updates.customerName) {
      payload.customerName = updates.customerName.slice(0, 140);
    }
  }

  if (updates.assignedStaffUid === null) {
    payload.assignedStaffUid = deleteField();
    payload.assignedStaffName = deleteField();
  } else if (updates.assignedStaffUid) {
    payload.assignedStaffUid = updates.assignedStaffUid.slice(0, 128);
    if (updates.assignedStaffName) {
      payload.assignedStaffName = updates.assignedStaffName.slice(0, 120);
    }
  }

  try {
    await updateDoc(doc(db, 'conversations', conversationId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `conversations/${conversationId}`);
  }
}

export async function deleteChatConversation(conversationId: string): Promise<void> {
  try {
    const msgsSnap = await getDocs(collection(db, 'conversations', conversationId, 'messages'));
    let batch = writeBatch(db);
    let ops = 0;

    for (const d of msgsSnap.docs) {
      batch.delete(d.ref);
      ops++;
      if (ops >= 400) {
        await batch.commit();
        batch = writeBatch(db);
        ops = 0;
      }
    }

    batch.delete(doc(db, 'conversations', conversationId));
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `conversations/${conversationId}`);
  }
}

export async function ingestMetaWebhookEvents(
  uid: string,
  events: MetaInboundWebhookEvent[],
  existingConversations: ChatConversation[],
  customers: Customer[]
): Promise<{
  ingestedEventIds: string[];
  newInboundCount: number;
  latestContactName?: string;
  latestPreview?: string;
}> {
  if (events.length === 0) {
    return { ingestedEventIds: [], newInboundCount: 0 };
  }

  const now = serverTimestamp();
  const ingestedEventIds: string[] = [];
  let newInboundCount = 0;
  let latestContactName: string | undefined;
  let latestPreview: string | undefined;

  // Group events by channel + externalThreadId
  const byThread = new Map<string, MetaInboundWebhookEvent[]>();
  for (const ev of events) {
    const key = `${ev.channel}:${ev.externalThreadId}`;
    const arr = byThread.get(key) || [];
    arr.push(ev);
    byThread.set(key, arr);
  }

  try {
    for (const threadEvents of byThread.values()) {
      const sorted = [...threadEvents].sort((a, b) => a.sentAtIso.localeCompare(b.sentAtIso));
      const firstEv = sorted[0];
      const normPhone = normalizePhoneDigits(firstEv.contactPhone);

      const matchedExisting = existingConversations.find(
        (c) =>
          c.channel === firstEv.channel &&
          (c.externalThreadId === firstEv.externalThreadId ||
            (normPhone && normalizePhoneDigits(c.contactPhone) === normPhone))
      );

      const convId = matchedExisting
        ? matchedExisting.id
        : `conv_${stableHashId(`${firstEv.channel}:${firstEv.externalThreadId}`)}`;

      const existingMsgIds = new Set<string>();
      if (matchedExisting) {
        const existingSnap = await getDocs(collection(db, 'conversations', convId, 'messages'));
        existingSnap.forEach((d) => {
          existingMsgIds.add(d.id);
          const extId = d.data()?.externalMessageId;
          if (typeof extId === 'string' && extId) existingMsgIds.add(extId);
        });
      }

      const newEvs: MetaInboundWebhookEvent[] = [];
      for (const ev of sorted) {
        const msgId = `msg_${stableHashId(`${convId}:${ev.externalMessageId}`)}`;
        if (existingMsgIds.has(msgId) || existingMsgIds.has(ev.externalMessageId)) {
          ingestedEventIds.push(ev.eventId);
          continue;
        }
        existingMsgIds.add(msgId);
        newEvs.push(ev);
      }

      if (newEvs.length === 0) continue;

      const lastEv = newEvs[newEvs.length - 1];
      const inboundCountDelta = newEvs.filter(
        (e) => e.direction === 'inbound' && e.messageType !== 'system'
      ).length;
      const latestRealInbound = [...newEvs]
        .reverse()
        .find((e) => e.direction === 'inbound' && !e.isSimulated && e.messageType !== 'system');

      const matchedCustomer =
        (matchedExisting?.customerId
          ? customers.find((c) => c.id === matchedExisting.customerId)
          : undefined) ||
        matchCustomerToContact(
          customers,
          firstEv.contactName,
          firstEv.contactPhone,
          firstEv.contactHandle
        );

      let batch = writeBatch(db);
      let ops = 0;

      const convRef = doc(db, 'conversations', convId);
      if (matchedExisting) {
        batch.update(convRef, {
          contactName: (matchedExisting.contactName || lastEv.contactName).slice(0, 140),
          ...(firstEv.contactPhone && !matchedExisting.contactPhone
            ? { contactPhone: firstEv.contactPhone.slice(0, 40) }
            : {}),
          ...(firstEv.contactHandle && !matchedExisting.contactHandle
            ? { contactHandle: firstEv.contactHandle.slice(0, 120) }
            : {}),
          ...(matchedCustomer && !matchedExisting.customerId
            ? {
                customerId: matchedCustomer.id,
                customerName: matchedCustomer.companyName.slice(0, 140),
              }
            : {}),
          status: inboundCountDelta > 0 && matchedExisting.status === 'Resolved' ? 'Open' : matchedExisting.status,
          unreadCount: Math.max(0, (matchedExisting.unreadCount || 0) + inboundCountDelta),
          messageCount: Math.max(0, (matchedExisting.messageCount || 0) + newEvs.length),
          lastMessageText: lastEv.body.replace(/\s+/g, ' ').trim().slice(0, 500) || '(Message)',
          lastMessageAt: lastEv.sentAtIso.slice(0, 40),
          ...(latestRealInbound ? { lastInboundAt: latestRealInbound.sentAtIso.slice(0, 40) } : {}),
          updatedAt: now,
        });
      } else {
        batch.set(convRef, {
          channel: firstEv.channel,
          externalThreadId: firstEv.externalThreadId.slice(0, 160),
          contactName: firstEv.contactName.slice(0, 140),
          ...(firstEv.contactPhone ? { contactPhone: firstEv.contactPhone.slice(0, 40) } : {}),
          ...(firstEv.contactHandle ? { contactHandle: firstEv.contactHandle.slice(0, 120) } : {}),
          ...(matchedCustomer
            ? {
                customerId: matchedCustomer.id,
                customerName: matchedCustomer.companyName.slice(0, 140),
              }
            : {}),
          status: 'Open' as ConversationStatus,
          unreadCount: inboundCountDelta,
          messageCount: newEvs.length,
          lastMessageText: lastEv.body.replace(/\s+/g, ' ').trim().slice(0, 500) || '(Message)',
          lastMessageAt: lastEv.sentAtIso.slice(0, 40),
          ...(latestRealInbound ? { lastInboundAt: latestRealInbound.sentAtIso.slice(0, 40) } : {}),
          importSource: firstEv.isSimulated ? 'Webhook Test' : 'Meta Webhook Live',
          ownerUid: uid,
          createdAt: now,
          updatedAt: now,
        });
      }
      ops++;

      for (const ev of newEvs) {
        const msgId = `msg_${stableHashId(`${convId}:${ev.externalMessageId}`)}`;
        batch.set(doc(db, 'conversations', convId, 'messages', msgId), {
          conversationId: convId,
          channel: ev.channel,
          externalMessageId: ev.externalMessageId.slice(0, 160),
          direction: ev.direction,
          senderName: ev.senderName.slice(0, 140),
          body: ev.body.slice(0, 4000),
          messageType: ev.messageType,
          ...(ev.mediaCaption ? { mediaCaption: ev.mediaCaption.slice(0, 400) } : {}),
          source: 'meta_webhook',
          sentAtIso: ev.sentAtIso.slice(0, 40),
          ownerUid: uid,
          createdAt: now,
        });
        ingestedEventIds.push(ev.eventId);
        if (ev.direction === 'inbound') {
          newInboundCount++;
          latestContactName = ev.contactName;
          latestPreview = ev.body.slice(0, 120);
        }
        ops++;
        if (ops >= 400) {
          await batch.commit();
          batch = writeBatch(db);
          ops = 0;
        }
      }

      if (ops > 0) {
        await batch.commit();
      }
    }

    return {
      ingestedEventIds,
      newInboundCount,
      latestContactName,
      latestPreview,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'conversations');
    return { ingestedEventIds: [], newInboundCount: 0 };
  }
}

export async function recordOutboundMetaMessage(
  uid: string,
  conversation: ChatConversation,
  payload: {
    externalMessageId: string;
    body: string;
    senderName: string;
    sentAtIso: string;
  }
): Promise<string> {
  const cleanBody = payload.body.trim().slice(0, 4000) || '(Sent via Meta Cloud API)';
  const msgId = `msg_${stableHashId(`${conversation.id}:${payload.externalMessageId}`)}`;
  const now = serverTimestamp();

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'conversations', conversation.id, 'messages', msgId), {
      conversationId: conversation.id,
      channel: conversation.channel,
      externalMessageId: payload.externalMessageId.slice(0, 160),
      direction: 'outbound',
      senderName: (payload.senderName.trim() || 'PowerSoft360').slice(0, 140),
      body: cleanBody,
      messageType: 'text',
      source: 'meta_webhook',
      sentAtIso: payload.sentAtIso.slice(0, 40),
      ownerUid: uid,
      createdAt: now,
    });

    batch.update(doc(db, 'conversations', conversation.id), {
      messageCount: Math.max(0, (conversation.messageCount || 0) + 1),
      lastMessageText: cleanBody.replace(/\s+/g, ' ').slice(0, 500),
      lastMessageAt: payload.sentAtIso.slice(0, 40),
      unreadCount: 0,
      updatedAt: now,
    });

    await batch.commit();
    return msgId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `conversations/${conversation.id}/messages/${msgId}`);
    return msgId;
  }
}

export async function createOrOpenWhatsAppConversation(
  uid: string,
  payload: {
    contactName: string;
    contactPhone: string;
    customerId?: string;
  },
  existingConversations: ChatConversation[],
  customers: Customer[]
): Promise<string> {
  const normDigits = normalizePhoneDigits(payload.contactPhone);
  if (!normDigits || normDigits.length < 7) {
    throw new Error('Enter a valid WhatsApp phone number with country code (e.g. +923048875272).');
  }

  const cleanPhone = payload.contactPhone.trim().startsWith('+')
    ? payload.contactPhone.trim().slice(0, 40)
    : `+${normDigits}`.slice(0, 40);

  const existing = existingConversations.find(
    (c) =>
      c.channel === 'whatsapp' &&
      (normalizePhoneDigits(c.contactPhone) === normDigits ||
        c.externalThreadId === `whatsapp_${normDigits}`)
  );
  if (existing) {
    return existing.id;
  }

  const externalThreadId = `whatsapp_${normDigits}`.slice(0, 160);
  const convId = `conv_${stableHashId(`whatsapp:${externalThreadId}`)}`;
  const now = serverTimestamp();
  const nowIso = new Date().toISOString().slice(0, 40);
  const matchedCustomer =
    (payload.customerId ? customers.find((c) => c.id === payload.customerId) : undefined) ||
    matchCustomerToContact(customers, payload.contactName, cleanPhone);

  try {
    await setDoc(doc(db, 'conversations', convId), {
      channel: 'whatsapp',
      externalThreadId,
      contactName: (payload.contactName.trim() || matchedCustomer?.companyName || cleanPhone).slice(0, 140),
      contactPhone: cleanPhone,
      ...(matchedCustomer
        ? {
            customerId: matchedCustomer.id,
            customerName: matchedCustomer.companyName.slice(0, 140),
          }
        : {}),
      status: 'Open' as ConversationStatus,
      unreadCount: 0,
      messageCount: 0,
      lastMessageText: 'Ready for WhatsApp Template outreach',
      lastMessageAt: nowIso,
      importSource: 'Manual Outbound',
      ownerUid: uid,
      createdAt: now,
      updatedAt: now,
    });
    return convId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `conversations/${convId}`);
    return convId;
  }
}
