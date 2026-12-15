import { User } from 'firebase/auth';
import { doc, getDoc, serverTimestamp, updateDoc, writeBatch } from 'firebase/firestore';
import {
  appCredentialDocId,
  db,
  formatDisplayUsername,
  handleFirestoreError,
  hashAppPassword,
  normalizeAppUsername,
  OperationType,
  resolveAppLoginEmail,
} from '../firebase';
import { AppSession, AuthBootstrapMeta, RolePermissionsMap } from '../types/cms';
import { DEFAULT_BRANDING, loadCompanyBranding } from '../components/PrintTemplates';

const allTrue = (): RolePermissionsMap[keyof RolePermissionsMap] => ({
  view: true,
  create: true,
  edit: true,
  delete: true,
  approve: true,
});

const readOnly = (): RolePermissionsMap[keyof RolePermissionsMap] => ({
  view: true,
  create: false,
  edit: false,
  delete: false,
  approve: false,
});

const none = (): RolePermissionsMap[keyof RolePermissionsMap] => ({
  view: false,
  create: false,
  edit: false,
  delete: false,
  approve: false,
});

export const DEFAULT_ROLES: Array<{
  id: string;
  name: string;
  description: string;
  isSystem: boolean;
  permissions: RolePermissionsMap;
}> = [
  {
    id: 'role_super_admin',
    name: 'Super Admin',
    description: 'Full unrestricted control across CMS, 3-level accounting, service items, payroll, and RBAC.',
    isSystem: true,
    permissions: {
      dashboard: allTrue(),
      inbox: allTrue(),
      accounting: allTrue(),
      cash_book: allTrue(),
      bank_book: allTrue(),
      journal_entries: allTrue(),
      services: allTrue(),
      proposals: allTrue(),
      agreements: allTrue(),
      projects: allTrue(),
      subscriptions: allTrue(),
      invoicing: allTrue(),
      unpost: allTrue(),
      hr_payroll: allTrue(),
      todos: allTrue(),
      rbac: allTrue(),
    },
  },
  {
    id: 'role_finance_controller',
    name: 'Finance Controller',
    description: 'Manages 3-level Chart of Accounts, Customers, Cash/Bank, Journal Entries, Invoicing, Un-Posting, and Payroll approval.',
    isSystem: true,
    permissions: {
      dashboard: readOnly(),
      inbox: readOnly(),
      accounting: allTrue(),
      cash_book: allTrue(),
      bank_book: allTrue(),
      journal_entries: allTrue(),
      services: allTrue(),
      proposals: { view: true, create: true, edit: true, delete: false, approve: true },
      agreements: { view: true, create: true, edit: true, delete: false, approve: true },
      projects: readOnly(),
      subscriptions: { view: true, create: true, edit: true, delete: false, approve: true },
      invoicing: allTrue(),
      unpost: allTrue(),
      hr_payroll: { view: true, create: false, edit: false, delete: false, approve: true },
      todos: allTrue(),
      rbac: none(),
    },
  },
  {
    id: 'role_project_manager',
    name: 'Project Manager',
    description: 'Manages client projects, backend support models, milestones, and engineer resource allocations.',
    isSystem: true,
    permissions: {
      dashboard: readOnly(),
      inbox: allTrue(),
      accounting: { view: true, create: true, edit: true, delete: false, approve: false },
      cash_book: { view: true, create: true, edit: true, delete: false, approve: false },
      bank_book: { view: true, create: true, edit: true, delete: false, approve: false },
      journal_entries: { view: true, create: true, edit: true, delete: false, approve: false },
      services: readOnly(),
      proposals: allTrue(),
      agreements: allTrue(),
      projects: allTrue(),
      subscriptions: readOnly(),
      invoicing: { view: true, create: true, edit: true, delete: false, approve: false },
      unpost: none(),
      hr_payroll: readOnly(),
      todos: allTrue(),
      rbac: none(),
    },
  },
  {
    id: 'role_hr_payroll',
    name: 'HR & Payroll Lead',
    description: 'Manages employee roster, biometric attendance terminals, advances/loans, and payroll generation.',
    isSystem: true,
    permissions: {
      dashboard: readOnly(),
      inbox: readOnly(),
      accounting: none(),
      cash_book: none(),
      bank_book: none(),
      journal_entries: none(),
      services: none(),
      proposals: none(),
      agreements: none(),
      projects: readOnly(),
      subscriptions: none(),
      invoicing: none(),
      unpost: none(),
      hr_payroll: allTrue(),
      todos: allTrue(),
      rbac: none(),
    },
  },
  {
    id: 'role_staff',
    name: 'Delivery Staff',
    description: 'Standard engineering view for assigned project milestones, service items, biometric logs, and team overview.',
    isSystem: true,
    permissions: {
      dashboard: readOnly(),
      inbox: { view: true, create: true, edit: true, delete: false, approve: false },
      accounting: readOnly(),
      cash_book: readOnly(),
      bank_book: readOnly(),
      journal_entries: readOnly(),
      services: readOnly(),
      proposals: readOnly(),
      agreements: readOnly(),
      projects: { view: true, create: false, edit: true, delete: false, approve: false },
      subscriptions: readOnly(),
      invoicing: none(),
      unpost: none(),
      hr_payroll: readOnly(),
      todos: { view: true, create: true, edit: true, delete: false, approve: false },
      rbac: none(),
    },
  },
];

export async function ensureDefaultRolesModulesSynced(user: User): Promise<void> {
  if (!user) return;
  if (typeof window !== 'undefined' && window.localStorage.getItem('axiomledger_roles_modules_v4') === '1') {
    return;
  }
  try {
    for (const defRole of DEFAULT_ROLES) {
      const ref = doc(db, 'roles', defRole.id);
      const snap = await getDoc(ref);
      if (!snap.exists()) continue;
      const existingPerms = (snap.data()?.permissions || {}) as Record<string, unknown>;
      const mergedPerms = { ...existingPerms };
      let missing = false;
      for (const [k, v] of Object.entries(defRole.permissions)) {
        if (!mergedPerms[k]) {
          mergedPerms[k] = k === 'agreements' && existingPerms.proposals ? existingPerms.proposals : v;
          missing = true;
        }
      }
      if (missing) {
        await updateDoc(ref, {
          permissions: mergedPerms,
          updatedAt: serverTimestamp(),
        });
      }
    }
    if (typeof window !== 'undefined') {
      window.localStorage.setItem('axiomledger_roles_modules_v4', '1');
    }
  } catch {
    // Non-admin or restricted session: skip silent sync cleanly
  }
}

export const TWO_LEVEL_COA_TEMPLATE = [
  // Level 1: Root Classes (01-000-0000)
  { id: 'coa_01_000_0000', code: '01-000-0000', name: 'Assets', level: 1, accountType: 'Asset', subType: 'Group', normalBalance: 'Debit', balance: 0, isSystem: true },
  { id: 'coa_02_000_0000', code: '02-000-0000', name: 'Liabilities', level: 1, accountType: 'Liability', subType: 'Group', normalBalance: 'Credit', balance: 0, isSystem: true },
  { id: 'coa_03_000_0000', code: '03-000-0000', name: 'Equity', level: 1, accountType: 'Equity', subType: 'Group', normalBalance: 'Credit', balance: 0, isSystem: true },
  { id: 'coa_04_000_0000', code: '04-000-0000', name: 'Revenue', level: 1, accountType: 'Revenue', subType: 'Group', normalBalance: 'Credit', balance: 0, isSystem: true },
  { id: 'coa_05_000_0000', code: '05-000-0000', name: 'Expenses', level: 1, accountType: 'Expense', subType: 'Group', normalBalance: 'Debit', balance: 0, isSystem: true },

  // Level 2: Account Groups (01-001-0000)
  { id: 'coa_01_001_0000', code: '01-001-0000', name: 'Current & Liquid Assets (Cash / Bank)', level: 2, accountType: 'Asset', subType: 'Group', parentId: 'coa_01_000_0000', normalBalance: 'Debit', balance: 0, isSystem: true },
  { id: 'coa_01_002_0000', code: '01-002-0000', name: 'Trade Receivables — Customers', level: 2, accountType: 'Asset', subType: 'Group', parentId: 'coa_01_000_0000', normalBalance: 'Debit', balance: 0, isSystem: true },
  { id: 'coa_01_003_0000', code: '01-003-0000', name: 'Fixed & Hardware Assets', level: 2, accountType: 'Asset', subType: 'Group', parentId: 'coa_01_000_0000', normalBalance: 'Debit', balance: 0, isSystem: true },
  { id: 'coa_02_001_0000', code: '02-001-0000', name: 'Current Liabilities', level: 2, accountType: 'Liability', subType: 'Group', parentId: 'coa_02_000_0000', normalBalance: 'Credit', balance: 0, isSystem: true },
  { id: 'coa_03_001_0000', code: '03-001-0000', name: 'Shareholders Equity & Retained Earnings', level: 2, accountType: 'Equity', subType: 'Group', parentId: 'coa_03_000_0000', normalBalance: 'Credit', balance: 0, isSystem: true },
  { id: 'coa_04_001_0000', code: '04-001-0000', name: 'Software, License & Support Revenue', level: 2, accountType: 'Revenue', subType: 'Group', parentId: 'coa_04_000_0000', normalBalance: 'Credit', balance: 0, isSystem: true },
  { id: 'coa_05_001_0000', code: '05-001-0000', name: 'Payroll & Delivery Expenses', level: 2, accountType: 'Expense', subType: 'Group', parentId: 'coa_05_000_0000', normalBalance: 'Debit', balance: 0, isSystem: true },
  { id: 'coa_05_002_0000', code: '05-002-0000', name: 'Cloud, Hosting & Admin Expenses', level: 2, accountType: 'Expense', subType: 'Group', parentId: 'coa_05_000_0000', normalBalance: 'Debit', balance: 0, isSystem: true },
];

export async function autoPopulateTwoLevelCoa(uid: string): Promise<void> {
  const now = serverTimestamp();
  try {
    const batch = writeBatch(db);
    for (const acc of TWO_LEVEL_COA_TEMPLATE) {
      const { id: accId, ...accFields } = acc;
      const ref = doc(db, 'accounts', accId);
      const snap = await getDoc(ref);
      if (snap.exists()) {
        batch.update(ref, {
          ...accFields,
          updatedAt: now,
        });
      } else {
        batch.set(ref, {
          ...accFields,
          ownerUid: uid,
          createdAt: now,
          updatedAt: now,
        });
      }
    }
    await batch.commit();
    if (typeof window !== 'undefined') {
      window.localStorage.removeItem('axiomledger_coa_cleared');
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'accounts');
  }
}

export async function claimFirstWorkspaceAdmin(
  user: User,
  details: { displayName: string; username: string; password: string; contactEmail?: string }
): Promise<{ meta: AuthBootstrapMeta; session: AppSession } | null> {
  const bootstrapRef = doc(db, 'systemMeta', 'authBootstrap');
  try {
    const existing = await getDoc(bootstrapRef);
    if (existing.exists()) {
      return null;
    }

    const cleanUsername = normalizeAppUsername(details.username || 'admin') || 'admin';
    if (cleanUsername.length < 2) {
      throw new Error('Admin Username must be at least 2 characters.');
    }
    const credId = appCredentialDocId(cleanUsername);
    if (!credId) {
      throw new Error('Please enter a valid Admin Username (letters, numbers, dot, underscore, hyphen).');
    }
    const { saltHex, hashHex } = await hashAppPassword(details.password);
    const cleanEmail = (
      details.contactEmail?.trim() ||
      user.email ||
      resolveAppLoginEmail(cleanUsername)
    ).toLowerCase();
    const cleanDisplayName = details.displayName.trim() || cleanUsername;
    const now = serverTimestamp();

    const [adminSnap, staffSnap] = await Promise.all([
      getDoc(doc(db, 'admins', user.uid)).catch(() => null),
      getDoc(doc(db, 'staffUsers', user.uid)).catch(() => null),
    ]);

    const batch = writeBatch(db);
    if (!adminSnap?.exists()) {
      batch.set(doc(db, 'admins', user.uid), {
        uid: user.uid,
        email: cleanEmail,
        createdAt: now,
      });
    }
    batch.set(bootstrapRef, {
      initialized: true,
      adminUid: user.uid,
      adminUsername: cleanUsername,
      adminEmail: cleanEmail,
      workspaceOwnerUid: user.uid,
      createdAt: now,
    });
    if (staffSnap?.exists()) {
      batch.update(doc(db, 'staffUsers', user.uid), {
        username: cleanUsername,
        displayName: cleanDisplayName,
        roleId: 'role_super_admin',
        roleName: 'Super Admin',
        department: 'Executive Operations',
        status: 'active',
        credentialId: credId,
        updatedAt: now,
      });
    } else {
      batch.set(doc(db, 'staffUsers', user.uid), {
        uid: user.uid,
        username: cleanUsername,
        email: cleanEmail,
        displayName: cleanDisplayName,
        roleId: 'role_super_admin',
        roleName: 'Super Admin',
        department: 'Executive Operations',
        status: 'active',
        credentialId: credId,
        workspaceOwnerUid: user.uid,
        ownerUid: user.uid,
        createdAt: now,
        updatedAt: now,
      });
    }
    batch.set(doc(db, 'appCredentials', credId), {
      username: cleanUsername,
      userType: 'staff',
      targetId: user.uid,
      displayName: cleanDisplayName,
      roleId: 'role_super_admin',
      roleName: 'Super Admin',
      department: 'Executive Operations',
      passwordSalt: saltHex,
      passwordHash: hashHex,
      isActive: true,
      workspaceOwnerUid: user.uid,
      ownerUid: user.uid,
      createdAt: now,
      updatedAt: now,
    });
    await batch.commit();

    return {
      meta: {
        id: 'authBootstrap',
        initialized: true,
        adminUid: user.uid,
        adminUsername: cleanUsername,
        adminEmail: cleanEmail,
        workspaceOwnerUid: user.uid,
      },
      session: {
        credentialId: credId,
        username: cleanUsername,
        userType: 'staff',
        targetId: user.uid,
        displayName: cleanDisplayName,
        roleId: 'role_super_admin',
        roleName: 'Super Admin',
        department: 'Executive Operations',
      },
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'systemMeta/authBootstrap');
  }
}

export async function ensureDefaultCompanyProfileSeeded(
  user: User,
  workspaceOwnerUid: string
): Promise<void> {
  const ref = doc(db, 'companyProfile', 'default');
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) return;
    const cached = loadCompanyBranding();
    const now = serverTimestamp();
    const batch = writeBatch(db);
    batch.set(ref, {
      companyName: cached.companyName || DEFAULT_BRANDING.companyName,
      legalName: cached.companyName || DEFAULT_BRANDING.companyName,
      tagline: cached.tagline || DEFAULT_BRANDING.tagline,
      taxId: cached.taxId || '',
      addressLine1: cached.addressLine1 || DEFAULT_BRANDING.addressLine1,
      addressLine2: cached.addressLine2 || DEFAULT_BRANDING.addressLine2,
      addressLine3: cached.addressLine3 || DEFAULT_BRANDING.addressLine3,
      city: 'Gujranwala',
      country: 'Pakistan',
      phone: cached.phone || DEFAULT_BRANDING.phone,
      email: cached.email || DEFAULT_BRANDING.email,
      website: cached.website || DEFAULT_BRANDING.website,
      defaultCurrency: 'PKR',
      defaultSignerName: 'Mahmood Ahmad',
      defaultSignerTitle: 'Director Human Resources & Operations',
      ...(cached.logoDataUrl ? { logoDataUrl: cached.logoDataUrl } : {}),
      updatedByUid: user.uid,
      updatedByName: user.displayName || formatDisplayUsername(user.email) || 'Administrator',
      ownerUid: workspaceOwnerUid || user.uid,
      createdAt: now,
      updatedAt: now,
    });
    await batch.commit();
  } catch {
    // Non-blocking if staff role cannot bootstrap
  }
}

export async function ensureUserAccessInitialized(user: User): Promise<void> {
  const isLegacyGmailAdmin = user.email === 'mahmoodahmad786@gmail.com';
  try {
    const adminRef = doc(db, 'admins', user.uid);
    const adminSnap = await getDoc(adminRef);
    const bootstrapSnap = await getDoc(doc(db, 'systemMeta', 'authBootstrap')).catch(() => null);
    const bootstrapData =
      bootstrapSnap && bootstrapSnap.exists()
        ? (bootstrapSnap.data() as Partial<AuthBootstrapMeta>)
        : null;

    if (isLegacyGmailAdmin && !adminSnap.exists()) {
      const batch = writeBatch(db);
      batch.set(adminRef, {
        uid: user.uid,
        email: user.email,
        createdAt: serverTimestamp(),
      });
      await batch.commit();
    }

    const isAdminUser =
      isLegacyGmailAdmin ||
      adminSnap.exists() ||
      bootstrapData?.adminUid === user.uid;

    const staffRef = doc(db, 'staffUsers', user.uid);
    const staffSnap = await getDoc(staffRef);
    if (!staffSnap.exists() && isAdminUser) {
      const batch = writeBatch(db);
      const derivedEmail = (user.email || 'admin@axiomledger.app').toLowerCase();
      const derivedUsername = bootstrapData?.adminUsername || formatDisplayUsername(derivedEmail) || 'admin';
      const workspaceOwnerUid = bootstrapData?.workspaceOwnerUid || user.uid;
      batch.set(staffRef, {
        uid: user.uid,
        username: derivedUsername,
        email: derivedEmail,
        displayName: user.displayName || derivedUsername || 'Workspace Admin',
        roleId: 'role_super_admin',
        roleName: 'Super Admin',
        department: 'Executive Operations',
        status: 'active',
        workspaceOwnerUid,
        ownerUid: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
    }

    if (isAdminUser) {
      await ensureDefaultCompanyProfileSeeded(
        user,
        bootstrapData?.workspaceOwnerUid || user.uid
      );
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `staffUsers/${user.uid}`);
  }
}

export const PROJECT_DEFINITIONS_SEED = [
  {
    id: 'pdef_001',
    projectCode: 'PRJ-DSK-01',
    name: 'PowerERP Desktop Accounting & POS Client',
    projectType: 'Desktop',
    description: 'Windows/macOS desktop client for multi-branch ledger, offline billing, and biometric hardware sync.',
    defaultSupportModel: 'Dedicated SLA 24/7',
    defaultMonthlyFee: 85000,
    defaultContractValue: 1850000,
    status: 'Active',
  },
  {
    id: 'pdef_002',
    projectCode: 'PRJ-CLD-02',
    name: 'Fleet Telemetry & Customs Dispatch Cloud ERP',
    projectType: 'Cloud',
    description: 'Cloud-hosted multi-warehouse dispatch engine, customs EDI portal, and automated billing.',
    defaultSupportModel: 'Dedicated SLA 24/7',
    defaultMonthlyFee: 120000,
    defaultContractValue: 3200000,
    status: 'Active',
  },
  {
    id: 'pdef_003',
    projectCode: 'PRJ-MOB-03',
    name: 'Driver & Field Dispatch Companion App (iOS / Android)',
    projectType: 'Mobile',
    description: 'Cross-platform mobile app for GPS check-ins, proof-of-delivery signatures, and expense capture.',
    defaultSupportModel: 'Managed Cloud Retainer',
    defaultMonthlyFee: 65000,
    defaultContractValue: 1250000,
    status: 'Active',
  },
  {
    id: 'pdef_004',
    projectCode: 'PRJ-WEB-04',
    name: 'Clinical Lab Diagnostic Web Portal',
    projectType: 'Web',
    description: 'Patient diagnostic report web portal and automated lab sample barcode workflow.',
    defaultSupportModel: 'Standard Business Hours',
    defaultMonthlyFee: 65000,
    defaultContractValue: 1450000,
    status: 'Active',
  },
  {
    id: 'pdef_005',
    projectCode: 'PRJ-API-05',
    name: 'Treasury Settlement Ledger API Gateway',
    projectType: 'API & Backend',
    description: 'High-throughput settlement ledger microservices with audit logging and bank IBFT reconciliation.',
    defaultSupportModel: 'Managed Cloud Retainer',
    defaultMonthlyFee: 95000,
    defaultContractValue: 2650000,
    status: 'Active',
  },
  {
    id: 'pdef_006',
    projectCode: 'PRJ-HYB-06',
    name: 'Omnichannel Retail POS & Cloud Inventory Bridge',
    projectType: 'Hybrid',
    description: 'Desktop POS terminals synchronized with cloud warehouse inventory across retail branches.',
    defaultSupportModel: 'On-Demand T&M',
    defaultMonthlyFee: 45000,
    defaultContractValue: 820000,
    status: 'Active',
  },
];

export async function ensureProjectDefinitionsSeeded(user: User): Promise<void> {
  if (typeof window !== 'undefined' && window.localStorage.getItem('axiomledger_pdefs_seeded') === '1') {
    return;
  }
  const uid = user.uid;
  const now = serverTimestamp();
  try {
    const firstSnap = await getDoc(doc(db, 'projectDefinitions', 'pdef_001'));
    if (firstSnap.exists()) {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem('axiomledger_pdefs_seeded', '1');
      }
      return;
    }
    const batch = writeBatch(db);
    for (const def of PROJECT_DEFINITIONS_SEED) {
      const { id: defId, ...defFields } = def;
      const ref = doc(db, 'projectDefinitions', defId);
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        batch.set(ref, {
          ...defFields,
          ownerUid: uid,
          createdAt: now,
          updatedAt: now,
        });
      }
    }
    await batch.commit();
    if (typeof window !== 'undefined') {
      window.localStorage.setItem('axiomledger_pdefs_seeded', '1');
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'projectDefinitions');
  }
}

export const PROPOSAL_DRAFTS_SEED = [
  {
    id: 'pdraft_desktop_std',
    draftName: 'Standard Desktop ERP & POS Application (v2026 Latest)',
    proposalType: 'Desktop Application',
    versionLabel: 'v2.4 Latest',
    titleTemplate: 'Enterprise Desktop ERP, Accounting & Multi-Branch POS Deployment',
    scopeSummary:
      'Design, customization, and on-premise deployment of a high-performance Windows Desktop ERP & Accounting application with offline-resilient SQL ledger storage, barcode POS billing, biometric attendance integration, and automated FBR-ready tax reporting.',
    deliverables:
      '• Signed Windows Desktop Installer (.exe/.msi) & local/LAN database server setup\n• Chart of Accounts, Inventory, Purchasing, Sales POS & Payroll modules\n• Biometric hardware bridge & thermal/A4 invoice print templates\n• Data migration from legacy Excel/accounting sheets\n• On-site staff training (2 sessions) & 90-day post-go-live warranty',
    deploymentTimeframe: '6–8 Weeks (Architecture, Customization, UAT & Rollout)',
    paymentTerms:
      '• 40% Advance mobilization upon proposal approval & agreement signing\n• 30% Upon UAT build installation at client premises\n• 30% Upon final production go-live & staff handover sign-off',
    termsAndConditions:
      '1. Proposal validity is 30 calendar days from the issue date.\n2. Client provides dedicated Windows Server / LAN workstation hardware meeting minimum specs.\n3. Outstation travel & lodging (if outside base city) will be billed at actuals.\n4. Annual maintenance & backend support starts after the 90-day warranty window.',
    agreementLegalClauses:
      '1. LICENSE & INTELLECTUAL PROPERTY: Upon full payment of contract fees, the Client receives a perpetual, non-exclusive corporate license to run the compiled Desktop Application across agreed terminals. Core framework source code remains the intellectual property of the Vendor.\n2. CONFIDENTIALITY: Both parties shall treat financial, customer, and architectural records exchanged during implementation as strictly confidential.\n3. CHANGE REQUESTS: Enhancements outside the baseline deliverables schedule will be scoped via a formal Change Order / Extension Proposal.\n4. GOVERNING LAW: This Agreement shall be governed by the applicable laws of Pakistan.',
    defaultLineItems: [
      { id: 'li_d1', title: 'Desktop ERP Core License & Multi-Branch Ledger Setup', description: 'Windows/macOS workstation bundle & SQL engine configuration', qty: 1, unitPrice: 650000, total: 650000 },
      { id: 'li_d2', title: 'Custom Workflow, POS & Print Format Customization', description: 'Tailored vouchers, barcode labels & thermal/A4 invoices', qty: 1, unitPrice: 320000, total: 320000 },
      { id: 'li_d3', title: 'Legacy Data Migration, UAT & On-Site Training', description: 'Opening balances, SKU import & 2 hands-on staff workshops', qty: 1, unitPrice: 180000, total: 180000 },
    ],
    defaultGstEnabled: false,
    defaultGstRate: 16,
    defaultWhtEnabled: false,
    defaultWhtRate: 4,
    isDefault: true,
    updatedByName: 'Workspace Architecture Team',
  },
  {
    id: 'pdraft_cloud_std',
    draftName: 'Cloud SaaS Web & Mobile Application (v2026 Latest)',
    proposalType: 'Cloud Application',
    versionLabel: 'v3.1 Latest',
    titleTemplate: 'Managed Cloud ERP, Real-Time Multi-Branch Web Portal & Mobile Sync',
    scopeSummary:
      'End-to-end architecture, development, and cloud deployment of a multi-tenant web application with role-based access control (RBAC), real-time dashboards, mobile companion PWA sync, automated daily encrypted backups, and 99.5% uptime SLA.',
    deliverables:
      '• Production Cloud Web Portal with SSL/TLS custom domain & dark/light theme\n• Granular RBAC roles, audit logs, and automated PDF/Excel exports\n• Mobile-ready PWA interface for field/executive approvals\n• CI/CD pipeline, automated off-site backups & monitoring alerts\n• Remote & live executive training + technical documentation',
    deploymentTimeframe: '8–10 Weeks (Sprint Milestones + Cloud Production Cutover)',
    paymentTerms:
      '• 35% Advance upon Agreement execution\n• 35% Upon Staging Beta release & client UAT walkthrough\n• 30% Upon Production Cloud launch & admin credential handover',
    termsAndConditions:
      '1. Cloud infrastructure hosting & third-party API quotas are billed as specified in the recurring subscription line item.\n2. Proposal pricing remains valid for 30 days.\n3. Client nominates a single Product Owner for weekly sprint sign-offs to preserve the 8–10 week timeline.',
    agreementLegalClauses:
      '1. CLOUD SERVICE AVAILABILITY & DATA OWNERSHIP: All transactional data entered by the Client remains the sole property of the Client, with on-demand JSON/CSV export rights. Vendor maintains 99.5% monthly uptime targets excluding scheduled maintenance windows.\n2. SECURITY & ACCESS: Authentication enforces encrypted transport (HTTPS/TLS) and role-level authorization.\n3. TERMINATION & TRANSITION: Either party may terminate recurring hosting with 30 days written notice; Vendor shall assist with a clean data archive export.\n4. GOVERNING LAW: Governed by the laws of Pakistan.',
    defaultLineItems: [
      { id: 'li_c1', title: 'Cloud Application Architecture & Core Modules Build', description: 'Multi-branch real-time cloud web portal & RBAC security', qty: 1, unitPrice: 1250000, total: 1250000 },
      { id: 'li_c2', title: 'Mobile PWA / Field Sync & Automated Reporting Engine', description: 'Responsive field operations & PDF/ledger analytics', qty: 1, unitPrice: 450000, total: 450000 },
      { id: 'li_c3', title: 'Cloud DevOps, SSL Setup & First-Quarter Managed Retainer', description: 'Automated daily backups, monitoring & SLA support', qty: 1, unitPrice: 240000, total: 240000 },
    ],
    defaultGstEnabled: false,
    defaultGstRate: 16,
    defaultWhtEnabled: false,
    defaultWhtRate: 4,
    isDefault: true,
    updatedByName: 'Workspace Architecture Team',
  },
  {
    id: 'pdraft_extension_std',
    draftName: 'Application Extension & Integration Upgrade (v2026 Latest)',
    proposalType: 'Application Extension',
    versionLabel: 'v2.0 Latest',
    titleTemplate: 'Module Extension, API Integration & Feature Upgrade for Existing System',
    scopeSummary:
      'Structured extension of an existing deployed software application to introduce new functional modules, third-party API/payment/biometric integrations, performance optimization, and backward-compatible database migrations without disrupting live operations.',
    deliverables:
      '• Impact analysis & schema migration plan for the existing production application\n• New extension module(s), UI screens, and permission controls\n• Integration testing in staging sandbox prior to live deployment\n• Zero-downtime cutover window & updated release notes\n• 45-day stabilization support covering the newly added extension',
    deploymentTimeframe: '3–4 Weeks (Zero-Downtime Extension Rollout)',
    paymentTerms:
      '• 50% Advance upon Extension Agreement approval\n• 50% Upon Staging UAT sign-off and production deployment',
    termsAndConditions:
      '1. Assumes existing application database and API endpoints are accessible for staging verification.\n2. Any newly discovered defects in pre-existing legacy modules outside this extension scope will be quoted separately.\n3. Valid for 21 calendar days.',
    agreementLegalClauses:
      '1. EXTENSION WARRANTY & COMPATIBILITY: Vendor warrants that the delivered extension modules will integrate cleanly with the specified baseline version of the Client’s existing application and provides a 45-day defect-remediation window post-deployment.\n2. BACKUP BEFORE CUTOVER: A verified full snapshot backup will be taken prior to applying schema or code updates.\n3. INTELLECTUAL PROPERTY & CONFIDENTIALITY: Governed under the same confidentiality and licensing terms as the Master Software Agreement under the laws of Pakistan.',
    defaultLineItems: [
      { id: 'li_e1', title: 'Extension Module Engineering & Existing DB Schema Bridge', description: 'New feature build integrated with live production records', qty: 1, unitPrice: 420000, total: 420000 },
      { id: 'li_e2', title: 'Staging Sandbox QA, Regression Testing & Live Cutover', description: 'Zero-downtime deployment & team orientation', qty: 1, unitPrice: 125000, total: 125000 },
    ],
    defaultGstEnabled: false,
    defaultGstRate: 16,
    defaultWhtEnabled: false,
    defaultWhtRate: 4,
    isDefault: true,
    updatedByName: 'Workspace Architecture Team',
  },
];

export async function ensureProposalDraftsSeeded(user: User): Promise<void> {
  if (typeof window !== 'undefined' && window.localStorage.getItem('axiomledger_propdrafts_seeded') === '1') {
    return;
  }
  const uid = user.uid;
  const now = serverTimestamp();
  try {
    const firstSnap = await getDoc(doc(db, 'proposalDrafts', 'pdraft_desktop_std'));
    if (firstSnap.exists()) {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem('axiomledger_propdrafts_seeded', '1');
      }
      return;
    }
    const batch = writeBatch(db);
    for (const draft of PROPOSAL_DRAFTS_SEED) {
      const { id: draftId, ...draftFields } = draft;
      const ref = doc(db, 'proposalDrafts', draftId);
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        batch.set(ref, {
          ...draftFields,
          ownerUid: uid,
          createdAt: now,
          updatedAt: now,
        });
      }
    }
    await batch.commit();
    if (typeof window !== 'undefined') {
      window.localStorage.setItem('axiomledger_propdrafts_seeded', '1');
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'proposalDrafts');
  }
}

export async function seedStarterWorkspaceData(user: User): Promise<void> {
  const uid = user.uid;
  const now = serverTimestamp();

  try {
    if (typeof window !== 'undefined' && window.localStorage.getItem('axiomledger_coa_cleared') === '1') {
      return;
    }
    // Check if new 01-001-0000 COA format already exists
    const existingNewCoa = await getDoc(doc(db, 'accounts', 'coa_01_000_0000'));
    if (existingNewCoa.exists()) {
      return;
    }

    // Clean up legacy v1 seed accounts/customers if present from prior run
    const legacyAccountIds = [
      'acc_1000', 'acc_2000', 'acc_3000', 'acc_4000', 'acc_5000',
      'acc_1100', 'acc_1200', 'acc_2100', 'acc_3100', 'acc_4100', 'acc_5100', 'acc_5200',
      'acc_1110', 'acc_1120', 'acc_1125', 'acc_1130', 'acc_1140', 'acc_1210',
      'acc_2110', 'acc_2120', 'acc_3110', 'acc_4110', 'acc_4120', 'acc_5110', 'acc_5210', 'acc_5220',
    ];
    const legacyCustomerIds = ['cust_meridian', 'cust_kestrel', 'cust_veritas', 'cust_solstice'];

    const adminCheck = await getDoc(doc(db, 'admins', uid)).catch(() => null);
    const isPrimaryAdmin =
      user.email === 'mahmoodahmad786@gmail.com' || Boolean(adminCheck && adminCheck.exists());
    const cleanupBatch = writeBatch(db);
    let cleanupCount = 0;
    for (const oldId of legacyAccountIds) {
      const ref = doc(db, 'accounts', oldId);
      const snap = await getDoc(ref);
      if (snap.exists() && (isPrimaryAdmin || (snap.data()?.ownerUid === uid && snap.data()?.isSystem === false))) {
        cleanupBatch.delete(ref);
        cleanupCount++;
      }
    }
    for (const oldCust of legacyCustomerIds) {
      const ref = doc(db, 'customers', oldCust);
      const snap = await getDoc(ref);
      if (snap.exists() && (isPrimaryAdmin || snap.data()?.ownerUid === uid)) {
        cleanupBatch.delete(ref);
        cleanupCount++;
      }
    }
    if (cleanupCount > 0) {
      await cleanupBatch.commit();
    }

    const upsertSeed = async (
      batch: ReturnType<typeof writeBatch>,
      colName: string,
      docId: string,
      fields: Record<string, unknown>,
      hasUpdatedAt: boolean
    ) => {
      const ref = doc(db, colName, docId);
      const snap = await getDoc(ref);
      if (snap.exists()) {
        if (hasUpdatedAt && (isPrimaryAdmin || snap.data()?.ownerUid === uid)) {
          batch.update(ref, { ...fields, updatedAt: now });
        }
      } else {
        batch.set(ref, {
          ...fields,
          ownerUid: uid,
          createdAt: now,
          ...(hasUpdatedAt ? { updatedAt: now } : {}),
        });
      }
    };

    // BATCH 1: Roles, 2-Level COA + Level 3 Ledger & Customer Accounts, Service Items, Employees
    const batch1 = writeBatch(db);

    for (const r of DEFAULT_ROLES) {
      const { id: roleId, ...roleFields } = r;
      await upsertSeed(batch1, 'roles', roleId, roleFields, true);
    }

    for (const acc of TWO_LEVEL_COA_TEMPLATE) {
      const { id: accId, ...accFields } = acc;
      await upsertSeed(batch1, 'accounts', accId, accFields, true);
    }

    // Level 3 Posting Ledger Accounts (Cash, Bank, Advances, Payables, Revenue, Expenses) in PKR
    const level3Accounts = [
      { id: 'coa_01_001_0001', code: '01-001-0001', name: 'Petty Cash Drawer (HQ)', level: 3, accountType: 'Asset', subType: 'Cash', parentId: 'coa_01_001_0000', normalBalance: 'Debit', balance: 285000, isSystem: true },
      { id: 'coa_01_001_0002', code: '01-001-0002', name: 'Meezan Bank Operating PKR', level: 3, accountType: 'Asset', subType: 'Bank', parentId: 'coa_01_001_0000', normalBalance: 'Debit', balance: 6850000, isSystem: true },
      { id: 'coa_01_001_0003', code: '01-001-0003', name: 'HBL Corporate Reserve PKR', level: 3, accountType: 'Asset', subType: 'Bank', parentId: 'coa_01_001_0000', normalBalance: 'Debit', balance: 3120000, isSystem: true },
      { id: 'coa_01_001_0004', code: '01-001-0004', name: 'Employee Advances & Loans', level: 3, accountType: 'Asset', subType: 'Standard', parentId: 'coa_01_001_0000', normalBalance: 'Debit', balance: 390000, isSystem: true },
      { id: 'coa_01_003_0001', code: '01-003-0001', name: 'Workstations & Biometric Hardware', level: 3, accountType: 'Asset', subType: 'Standard', parentId: 'coa_01_003_0000', normalBalance: 'Debit', balance: 2400000, isSystem: true },
      { id: 'coa_02_001_0001', code: '02-001-0001', name: 'Accounts Payable (Vendors)', level: 3, accountType: 'Liability', subType: 'Payable', parentId: 'coa_02_001_0000', normalBalance: 'Credit', balance: 460000, isSystem: true },
      { id: 'coa_02_001_0002', code: '02-001-0002', name: 'Accrued Salaries & Tax Payable', level: 3, accountType: 'Liability', subType: 'Standard', parentId: 'coa_02_001_0000', normalBalance: 'Credit', balance: 620000, isSystem: true },
      { id: 'coa_03_001_0001', code: '03-001-0001', name: 'Paid-Up Capital & Retained Earnings', level: 3, accountType: 'Equity', subType: 'Standard', parentId: 'coa_03_001_0000', normalBalance: 'Credit', balance: 8500000, isSystem: true },
      { id: 'coa_04_001_0001', code: '04-001-0001', name: 'Project Milestone & License Revenue', level: 3, accountType: 'Revenue', subType: 'Standard', parentId: 'coa_04_001_0000', normalBalance: 'Credit', balance: 6420000, isSystem: true },
      { id: 'coa_04_001_0002', code: '04-001-0002', name: 'Backend Support & Subscription Revenue', level: 3, accountType: 'Revenue', subType: 'Standard', parentId: 'coa_04_001_0000', normalBalance: 'Credit', balance: 2380000, isSystem: true },
      { id: 'coa_05_001_0001', code: '05-001-0001', name: 'Engineering Salaries & Overtime', level: 3, accountType: 'Expense', subType: 'Standard', parentId: 'coa_05_001_0000', normalBalance: 'Debit', balance: 2950000, isSystem: true },
      { id: 'coa_05_002_0001', code: '05-002-0001', name: 'Cloud Servers & Hosting', level: 3, accountType: 'Expense', subType: 'Standard', parentId: 'coa_05_002_0000', normalBalance: 'Debit', balance: 540000, isSystem: true },
      { id: 'coa_05_002_0002', code: '05-002-0002', name: 'Office Utilities & Software Licenses', level: 3, accountType: 'Expense', subType: 'Standard', parentId: 'coa_05_002_0000', normalBalance: 'Debit', balance: 280000, isSystem: true },
    ];

    for (const acc of level3Accounts) {
      const { id: accId, ...accFields } = acc;
      await upsertSeed(batch1, 'accounts', accId, accFields, true);
    }

    // Level 3 Customer Accounts directly inside Chart of Accounts (01-002-0001 .. 0004)
    const customerAccountsSeed = [
      {
        id: 'coa_01_002_0001',
        code: '01-002-0001',
        name: 'Crescent Logistics (Pvt) Ltd',
        level: 3,
        accountType: 'Asset',
        subType: 'Customer',
        parentId: 'coa_01_002_0000',
        normalBalance: 'Debit',
        balance: 545000,
        isSystem: false,
        contactPerson: 'Bilal Siddiqui',
        email: 'billing@crescentlogistics.pk',
        mobile: '+92-300-8421190',
        phone: '+92-42-35761120',
        address: 'Plot 14, Gulberg III, Lahore',
        taxId: 'NTN-4192014-8',
        openingBalance: 145000,
        totalSpent: 3450000,
        loyaltyTier: 'Gold',
        loyaltyPoints: 34500,
        customerStatus: 'Active',
      },
      {
        id: 'coa_01_002_0002',
        code: '01-002-0002',
        name: 'Indus FinTech Solutions',
        level: 3,
        accountType: 'Asset',
        subType: 'Customer',
        parentId: 'coa_01_002_0000',
        normalBalance: 'Debit',
        balance: 0,
        isSystem: false,
        contactPerson: 'Ayesha Tariq',
        email: 'accounts@indusfintech.pk',
        mobile: '+92-321-2904411',
        phone: '+92-21-35820911',
        address: '12th Floor, Harbour Front, Clifton, Karachi',
        taxId: 'NTN-7820194-2',
        openingBalance: 0,
        totalSpent: 2840000,
        loyaltyTier: 'Gold',
        loyaltyPoints: 28400,
        customerStatus: 'Active',
      },
      {
        id: 'coa_01_002_0003',
        code: '01-002-0003',
        name: 'Al-Shifa Diagnostics Network',
        level: 3,
        accountType: 'Asset',
        subType: 'Customer',
        parentId: 'coa_01_002_0000',
        normalBalance: 'Debit',
        balance: 480000,
        isSystem: false,
        contactPerson: 'Dr. Kamran Malik',
        email: 'finance@alshifalab.pk',
        mobile: '+92-333-5118820',
        phone: '+92-51-2829010',
        address: 'Blue Area, Jinnah Avenue, Islamabad',
        taxId: 'NTN-3309182-5',
        openingBalance: 120000,
        totalSpent: 1180000,
        loyaltyTier: 'Silver',
        loyaltyPoints: 11800,
        customerStatus: 'Active',
      },
      {
        id: 'coa_01_002_0004',
        code: '01-002-0004',
        name: 'Ravi Retail & POS Group',
        level: 3,
        accountType: 'Asset',
        subType: 'Customer',
        parentId: 'coa_01_002_0000',
        normalBalance: 'Debit',
        balance: 265000,
        isSystem: false,
        contactPerson: 'Usman Qureshi',
        email: 'ap@raviretail.pk',
        mobile: '+92-345-4091122',
        phone: '+92-42-36652010',
        address: 'Main Boulevard, DHA Phase 5, Lahore',
        taxId: 'NTN-6120984-1',
        openingBalance: 65000,
        totalSpent: 420000,
        loyaltyTier: 'Bronze',
        loyaltyPoints: 4200,
        customerStatus: 'Active',
      },
    ];

    for (const c of customerAccountsSeed) {
      const { id: custId, ...custFields } = c;
      await upsertSeed(batch1, 'accounts', custId, custFields, true);
    }

    // Service Item List (Visit / Year Closing / Monthly Backend / Quarterly Backend / Yearly Backend Support + Application License Agreements)
    const serviceItemsSeed = [
      {
        id: 'svc_001',
        itemCode: 'SVC-LIC-01',
        itemName: 'PowerERP Enterprise Application License (Annual)',
        itemCategory: 'Application License',
        serviceType: 'Yearly Backend Support',
        description: 'Multi-branch ERP & Accounting enterprise software license for up to 50 concurrent users with annual backend support.',
        rate: 850000,
        isApplicationLicense: true,
        agreementDescription:
          'LICENSE GRANT & SCOPE: PowerSoft360-CRM grants the Licensee a non-exclusive, non-transferable enterprise license to deploy PowerERP across designated corporate branches for a 12-month term.',
        termsAndConditions:
          '1. Payment is due 100% in advance in PKR.\n2. Source code remains the intellectual property of PowerSoft360-CRM.\n3. Includes critical security patches and 99.5% uptime SLA during active subscription.',
        status: 'Active',
      },
      {
        id: 'svc_002',
        itemCode: 'SVC-MNT-01',
        itemName: 'Monthly Backend Support & Server Administration',
        itemCategory: 'Backend Support',
        serviceType: 'Monthly Backend',
        description: '24/7 database backups, API health monitoring, and monthly hotfix deployment.',
        rate: 75000,
        isApplicationLicense: false,
        agreementDescription: '',
        termsAndConditions:
          'Monthly retainer billed on the 1st of each calendar month. Unused support hours do not roll over.',
        status: 'Active',
      },
      {
        id: 'svc_003',
        itemCode: 'SVC-QTR-01',
        itemName: 'Quarterly Backend Optimization & Security Audit',
        itemCategory: 'Backend Support',
        serviceType: 'Quarterly Backend',
        description: 'Quarterly SQL query tuning, vulnerability scanning, and cloud scaling review.',
        rate: 195000,
        isApplicationLicense: false,
        agreementDescription: '',
        termsAndConditions:
          'Billed quarterly in advance. Includes scheduled maintenance window coordination.',
        status: 'Active',
      },
      {
        id: 'svc_004',
        itemCode: 'SVC-YRC-01',
        itemName: 'Fiscal Year Closing & Ledger Reconciliation Service',
        itemCategory: 'Year Closing & Audit',
        serviceType: 'Year Closing',
        description: 'End-of-year database archiving, Chart of Accounts closing entries, and audit trail export.',
        rate: 140000,
        isApplicationLicense: false,
        agreementDescription: '',
        termsAndConditions:
          'Requires frozen transaction cut-off date confirmation from client finance controller prior to execution.',
        status: 'Active',
      },
      {
        id: 'svc_005',
        itemCode: 'SVC-VST-01',
        itemName: 'On-Site Engineering & Biometric Hardware Visit',
        itemCategory: 'Consulting & Visit',
        serviceType: 'Visit',
        description: 'Dedicated senior engineer on-site deployment, biometric terminal calibration, and staff training visit.',
        rate: 25000,
        isApplicationLicense: false,
        agreementDescription: '',
        termsAndConditions:
          'Per-visit flat charge within city limits. Outstation travel & lodging billed at actuals.',
        status: 'Active',
      },
    ];

    for (const svc of serviceItemsSeed) {
      const { id: svcId, ...svcFields } = svc;
      await upsertSeed(batch1, 'serviceItems', svcId, svcFields, true);
    }

    // Employees (PKR Compensation)
    const employeesSeed = [
      {
        id: 'emp_001',
        empCode: 'EMP-101',
        fullName: 'David Chen',
        email: 'david.chen@powercrm.pk',
        phone: '+92-300-7024411',
        department: 'Platform Engineering',
        designation: 'Director of Operations',
        joinDate: '2023-02-14',
        baseSalary: 450000,
        hourlyRate: 2800,
        bankAccount: 'Meezan ****4821',
        biometricDeviceId: 'BIO-FP-0101',
        avatarUrl: '/src/assets/images/avatar_director_ops_1795076765516.jpg',
        status: 'Active',
      },
      {
        id: 'emp_002',
        empCode: 'EMP-102',
        fullName: 'Sarah Jenkins',
        email: 'sarah.jenkins@powercrm.pk',
        phone: '+92-300-7024419',
        department: 'Cloud Architecture',
        designation: 'Principal Systems Architect',
        joinDate: '2023-06-01',
        baseSalary: 380000,
        hourlyRate: 2400,
        bankAccount: 'HBL ****9032',
        biometricDeviceId: 'BIO-FP-0102',
        avatarUrl: '/src/assets/images/avatar_lead_architect_1795076765698.jpg',
        status: 'Active',
      },
      {
        id: 'emp_003',
        empCode: 'EMP-103',
        fullName: 'Claire Thornton',
        email: 'claire.thornton@powercrm.pk',
        phone: '+92-300-7024430',
        department: 'Finance & Compliance',
        designation: 'Senior Finance Controller',
        joinDate: '2024-01-10',
        baseSalary: 320000,
        hourlyRate: 2000,
        bankAccount: 'Meezan ****2109',
        biometricDeviceId: 'BIO-FP-0103',
        avatarUrl: '/src/assets/images/avatar_finance_controller_1795076765102.jpg',
        status: 'Active',
      },
      {
        id: 'emp_004',
        empCode: 'EMP-104',
        fullName: 'Omar Farooq',
        email: 'omar.farooq@powercrm.pk',
        phone: '+92-321-7024455',
        department: 'Full-Stack Delivery',
        designation: 'Senior React & API Engineer',
        joinDate: '2024-04-15',
        baseSalary: 260000,
        hourlyRate: 1650,
        bankAccount: 'HBL ****7712',
        biometricDeviceId: 'BIO-FP-0104',
        avatarUrl: '',
        status: 'Active',
      },
      {
        id: 'emp_005',
        empCode: 'EMP-105',
        fullName: 'Hannah Brooks',
        email: 'hannah.brooks@powercrm.pk',
        phone: '+92-333-7024488',
        department: 'QA & DevOps',
        designation: 'Automation & SRE Lead',
        joinDate: '2024-08-01',
        baseSalary: 225000,
        hourlyRate: 1450,
        bankAccount: 'Meezan ****6615',
        biometricDeviceId: 'BIO-FP-0105',
        avatarUrl: '',
        status: 'Active',
      },
    ];

    for (const e of employeesSeed) {
      const { id: empId, ...empFields } = e;
      await upsertSeed(batch1, 'employees', empId, empFields, true);
    }

    for (const def of PROJECT_DEFINITIONS_SEED) {
      const { id: defId, ...defFields } = def;
      await upsertSeed(batch1, 'projectDefinitions', defId, defFields, true);
    }

    await batch1.commit();
    if (typeof window !== 'undefined') {
      window.localStorage.setItem('axiomledger_pdefs_seeded', '1');
    }

    // BATCH 2: Projects, Subscriptions, Service Invoices, Journal Entries, Attendance, Loans, Payrolls (PKR)
    const batch2 = writeBatch(db);

    const projectsSeed = [
      {
        id: 'proj_fleet_erp',
        projectDefId: 'pdef_002',
        customerId: 'coa_01_002_0001',
        customerName: 'Crescent Logistics (Pvt) Ltd',
        code: 'PRJ-CLD-02',
        name: 'Fleet Telemetry & Customs Dispatch Cloud ERP',
        projectType: 'Cloud',
        supportModel: 'Dedicated SLA 24/7',
        supportMonthlyFee: 120000,
        slaResponseHours: 1,
        contractValue: 3200000,
        startDate: '2026-06-01',
        targetDate: '2026-12-20',
        status: 'In Progress',
        progress: 72,
        description: 'Cloud-hosted multi-warehouse dispatch engine, customs EDI portal, and automated billing.',
      },
      {
        id: 'proj_crescent_mob',
        projectDefId: 'pdef_003',
        customerId: 'coa_01_002_0001',
        customerName: 'Crescent Logistics (Pvt) Ltd',
        code: 'PRJ-MOB-03',
        name: 'Driver & Field Dispatch Companion App (iOS / Android)',
        projectType: 'Mobile',
        supportModel: 'Managed Cloud Retainer',
        supportMonthlyFee: 65000,
        slaResponseHours: 4,
        contractValue: 1250000,
        startDate: '2026-09-01',
        targetDate: '2027-02-15',
        status: 'In Progress',
        progress: 40,
        description: 'Cross-platform mobile app for GPS check-ins, proof-of-delivery signatures, and expense capture.',
      },
      {
        id: 'proj_indus_core',
        projectDefId: 'pdef_005',
        customerId: 'coa_01_002_0002',
        customerName: 'Indus FinTech Solutions',
        code: 'PRJ-API-05',
        name: 'Treasury Settlement Ledger API Gateway',
        projectType: 'API & Backend',
        supportModel: 'Managed Cloud Retainer',
        supportMonthlyFee: 95000,
        slaResponseHours: 4,
        contractValue: 2650000,
        startDate: '2026-07-15',
        targetDate: '2026-11-30',
        status: 'UAT',
        progress: 88,
        description: 'High-throughput settlement ledger microservices with audit logging and bank IBFT reconciliation.',
      },
      {
        id: 'proj_shifa_portal',
        projectDefId: 'pdef_004',
        customerId: 'coa_01_002_0003',
        customerName: 'Al-Shifa Diagnostics Network',
        code: 'PRJ-WEB-04',
        name: 'Clinical Lab Diagnostic Web Portal',
        projectType: 'Web',
        supportModel: 'Standard Business Hours',
        supportMonthlyFee: 65000,
        slaResponseHours: 8,
        contractValue: 1450000,
        startDate: '2026-08-20',
        targetDate: '2027-01-15',
        status: 'In Progress',
        progress: 48,
        description: 'Patient diagnostic report web portal and automated lab sample barcode workflow.',
      },
      {
        id: 'proj_ravi_pos',
        projectDefId: 'pdef_006',
        customerId: 'coa_01_002_0004',
        customerName: 'Ravi Retail & POS Group',
        code: 'PRJ-HYB-06',
        name: 'Omnichannel Retail POS & Cloud Inventory Bridge',
        projectType: 'Hybrid',
        supportModel: 'On-Demand T&M',
        supportMonthlyFee: 45000,
        slaResponseHours: 24,
        contractValue: 820000,
        startDate: '2026-09-10',
        targetDate: '2026-12-10',
        status: 'Planning',
        progress: 25,
        description: 'Desktop POS terminals synchronized with cloud warehouse inventory across retail branches.',
      },
    ];

    for (const p of projectsSeed) {
      const { id: projId, ...projFields } = p;
      await upsertSeed(batch2, 'projects', projId, projFields, true);
    }

    const subscriptionsSeed = [
      {
        id: 'sub_crescent_mo',
        customerId: 'coa_01_002_0001',
        customerName: 'Crescent Logistics (Pvt) Ltd',
        projectId: 'proj_fleet_erp',
        planName: 'Monthly Backend Support & SRE Retainer',
        billingCycle: 'Monthly',
        amount: 120000,
        supportTier: 'Dedicated SLA 24/7',
        startDate: '2026-06-01',
        nextBillingDate: '2026-12-01',
        autoRenew: true,
        status: 'Active',
      },
      {
        id: 'sub_indus_qtr',
        customerId: 'coa_01_002_0002',
        customerName: 'Indus FinTech Solutions',
        projectId: 'proj_indus_core',
        planName: 'Quarterly Backend Optimization & Compliance',
        billingCycle: 'Quarterly',
        amount: 285000,
        supportTier: 'Managed Cloud Retainer',
        startDate: '2026-07-01',
        nextBillingDate: '2027-01-01',
        autoRenew: true,
        status: 'Active',
      },
      {
        id: 'sub_shifa_yr',
        customerId: 'coa_01_002_0003',
        customerName: 'Al-Shifa Diagnostics Network',
        projectId: 'proj_shifa_portal',
        planName: 'Yearly Backend Support & License Renewal',
        billingCycle: 'Yearly',
        amount: 850000,
        supportTier: 'Standard Business Hours',
        startDate: '2026-01-15',
        nextBillingDate: '2027-01-15',
        autoRenew: true,
        status: 'Active',
      },
      {
        id: 'sub_ravi_mo',
        customerId: 'coa_01_002_0004',
        customerName: 'Ravi Retail & POS Group',
        projectId: 'proj_ravi_pos',
        planName: 'Monthly POS Connector Support',
        billingCycle: 'Monthly',
        amount: 45000,
        supportTier: 'On-Demand T&M',
        startDate: '2026-09-15',
        nextBillingDate: '2026-11-15',
        autoRenew: true,
        status: 'Active',
      },
    ];

    for (const s of subscriptionsSeed) {
      const { id: subId, ...subFields } = s;
      await upsertSeed(batch2, 'subscriptions', subId, subFields, true);
    }

    const bankAccountsSeed = [
      {
        id: 'bank_meezan_01',
        bankName: 'Meezan Bank Limited',
        accountTitle: 'PowerSoft360-CRM (Pvt) Ltd',
        accountNumber: '0214-0104829104',
        iban: 'PK36MEZN0002140104829104',
        branchName: 'Shahrah-e-Faisal Corporate Branch, Karachi',
        isDefault: true,
        status: 'Active',
      },
      {
        id: 'bank_hbl_01',
        bankName: 'Habib Bank Limited (HBL)',
        accountTitle: 'PowerSoft360-CRM (Pvt) Ltd',
        accountNumber: '1489-79012456-03',
        iban: 'PK12HABB0014897901245603',
        branchName: 'Gulberg III Main Boulevard Branch, Lahore',
        isDefault: true,
        status: 'Active',
      },
    ];

    for (const ba of bankAccountsSeed) {
      const { id: bankId, ...bankFields } = ba;
      await upsertSeed(batch2, 'bankAccounts', bankId, bankFields, true);
    }

    const invoicesSeed = [
      {
        id: 'inv_2026_101',
        invoiceNumber: 'INV-2026-101',
        customerId: 'coa_01_002_0001',
        customerName: 'Crescent Logistics (Pvt) Ltd',
        projectId: 'proj_fleet_erp',
        issueDate: '2026-10-01',
        dueDate: '2026-10-15',
        lineItems: [
          { serviceItemId: 'svc_001', serviceType: 'Yearly Backend Support', description: 'PowerERP Enterprise Application License (Annual)', qty: 1, unitPrice: 850000, total: 850000 },
          { serviceItemId: 'svc_002', serviceType: 'Monthly Backend', description: 'Monthly Backend Support & Server Administration', qty: 1, unitPrice: 75000, total: 75000 },
        ],
        includePreviousBalance: true,
        previousBalanceAmount: 145000,
        discountType: 'Percentage',
        discountValue: 5,
        discountAmount: 46250,
        taxRate: 0,
        taxAmount: 0,
        subtotal: 925000,
        totalAmount: 1023750,
        paidAmount: 623750,
        balanceDue: 400000,
        status: 'Overdue',
        lastReminderSentAt: '2026-11-10T09:30:00Z',
        reminderCount: 1,
        showBankAccounts: true,
        paymentBankAccounts: [
          {
            id: 'bank_meezan_01',
            bankName: 'Meezan Bank Limited',
            accountTitle: 'PowerSoft360-CRM (Pvt) Ltd',
            accountNumber: '0214-0104829104',
            iban: 'PK36MEZN0002140104829104',
            branchName: 'Shahrah-e-Faisal Corporate Branch, Karachi',
          },
          {
            id: 'bank_hbl_01',
            bankName: 'Habib Bank Limited (HBL)',
            accountTitle: 'PowerSoft360-CRM (Pvt) Ltd',
            accountNumber: '1489-79012456-03',
            iban: 'PK12HABB0014897901245603',
            branchName: 'Gulberg III Main Boulevard Branch, Lahore',
          },
        ],
        agreementDescription:
          'LICENSE GRANT & SCOPE: PowerSoft360-CRM grants the Licensee a non-exclusive, non-transferable enterprise license to deploy PowerERP across designated corporate branches for a 12-month term.',
        termsAndConditions:
          '1. Payment is due 100% in advance in PKR.\n2. Source code remains the intellectual property of PowerSoft360-CRM.\n3. Includes critical security patches and 99.5% uptime SLA during active subscription.',
        notes: 'Includes PKR 145,000 brought-forward opening balance & 5% Gold tier discount.',
      },
      {
        id: 'inv_2026_102',
        invoiceNumber: 'INV-2026-102',
        customerId: 'coa_01_002_0002',
        customerName: 'Indus FinTech Solutions',
        projectId: 'proj_indus_core',
        issueDate: '2026-10-20',
        dueDate: '2026-11-05',
        lineItems: [
          { serviceItemId: 'svc_003', serviceType: 'Quarterly Backend', description: 'Quarterly Backend Optimization & Security Audit', qty: 1, unitPrice: 195000, total: 195000 },
          { serviceItemId: 'svc_004', serviceType: 'Year Closing', description: 'Fiscal Year Closing & Ledger Reconciliation Service', qty: 1, unitPrice: 140000, total: 140000 },
        ],
        includePreviousBalance: false,
        previousBalanceAmount: 0,
        discountType: 'Fixed',
        discountValue: 15000,
        discountAmount: 15000,
        taxRate: 0,
        taxAmount: 0,
        subtotal: 335000,
        totalAmount: 320000,
        paidAmount: 320000,
        balanceDue: 0,
        status: 'Paid',
        reminderCount: 0,
        agreementDescription: '',
        termsAndConditions: 'Billed quarterly in advance. Includes scheduled maintenance window coordination.',
        notes: 'Settled via Meezan Bank Operating PKR.',
      },
      {
        id: 'inv_2026_103',
        invoiceNumber: 'INV-2026-103',
        customerId: 'coa_01_002_0003',
        customerName: 'Al-Shifa Diagnostics Network',
        projectId: 'proj_shifa_portal',
        issueDate: '2026-11-02',
        dueDate: '2026-11-16',
        lineItems: [
          { serviceItemId: 'svc_005', serviceType: 'Visit', description: 'On-Site Engineering & Biometric Hardware Visit (4 Branches)', qty: 4, unitPrice: 25000, total: 100000 },
          { serviceItemId: 'svc_002', serviceType: 'Monthly Backend', description: 'Monthly Backend Support & Server Administration', qty: 4, unitPrice: 75000, total: 300000 },
        ],
        includePreviousBalance: true,
        previousBalanceAmount: 120000,
        discountType: 'Percentage',
        discountValue: 0,
        discountAmount: 0,
        taxRate: 0,
        taxAmount: 0,
        subtotal: 400000,
        totalAmount: 520000,
        paidAmount: 160000,
        balanceDue: 360000,
        status: 'Overdue',
        reminderCount: 0,
        agreementDescription: '',
        termsAndConditions: 'Per-visit flat charge within city limits. Monthly retainer billed on the 1st of each month.',
        notes: 'Includes PKR 120,000 brought-forward opening balance.',
      },
      {
        id: 'inv_2026_104',
        invoiceNumber: 'INV-2026-104',
        customerId: 'coa_01_002_0004',
        customerName: 'Ravi Retail & POS Group',
        projectId: 'proj_ravi_pos',
        issueDate: '2026-11-12',
        dueDate: '2026-11-28',
        lineItems: [
          { serviceItemId: 'svc_005', serviceType: 'Visit', description: 'POS Branch Synchronization Setup Visit', qty: 2, unitPrice: 25000, total: 50000 },
          { serviceItemId: 'svc_002', serviceType: 'Monthly Backend', description: 'Monthly Backend Support (Nov 2026)', qty: 2, unitPrice: 75000, total: 150000 },
        ],
        includePreviousBalance: false,
        previousBalanceAmount: 0,
        discountType: 'Fixed',
        discountValue: 0,
        discountAmount: 0,
        taxRate: 0,
        taxAmount: 0,
        subtotal: 200000,
        totalAmount: 200000,
        paidAmount: 0,
        balanceDue: 200000,
        status: 'Sent',
        reminderCount: 0,
        agreementDescription: '',
        termsAndConditions: 'Net-16 payment terms in PKR.',
        notes: 'Net-16 invoice terms.',
      },
    ];

    for (const inv of invoicesSeed) {
      const { id: invId, ...invFields } = inv;
      await upsertSeed(batch2, 'invoices', invId, invFields, true);
    }

    const journalSeed = [
      {
        id: 'je_2026_001',
        entryNumber: 'JE-2026-001',
        entryDate: '2026-10-25',
        description: 'Customer Payment Receipt — Indus FinTech Solutions (INV-2026-102)',
        referenceType: 'InvoicePayment',
        referenceId: 'inv_2026_102',
        lines: [
          { accountId: 'coa_01_001_0002', accountCode: '01-001-0002', accountName: 'Meezan Bank Operating PKR', debit: 320000, credit: 0, memo: 'IBFT settlement' },
          { accountId: 'coa_01_002_0002', accountCode: '01-002-0002', accountName: 'Indus FinTech Solutions', debit: 0, credit: 320000, memo: 'Clear AR INV-2026-102' },
        ],
        totalDebit: 320000,
        totalCredit: 320000,
        status: 'Posted',
      },
      {
        id: 'je_2026_002',
        entryNumber: 'JE-2026-002',
        entryDate: '2026-11-01',
        description: 'Monthly Cloud Infrastructure & Hosting Accrual',
        referenceType: 'Manual',
        lines: [
          { accountId: 'coa_05_002_0001', accountCode: '05-002-0001', accountName: 'Cloud Servers & Hosting', debit: 185000, credit: 0, memo: 'Production cluster hosting' },
          { accountId: 'coa_01_001_0002', accountCode: '01-001-0002', accountName: 'Meezan Bank Operating PKR', debit: 0, credit: 185000, memo: 'Bank transfer' },
        ],
        totalDebit: 185000,
        totalCredit: 185000,
        status: 'Posted',
      },
      {
        id: 'je_2026_003',
        entryNumber: 'JE-2026-003',
        entryDate: '2026-11-05',
        description: 'Salary Advance & Equipment Loan Disbursement — Omar Farooq & Hannah Brooks',
        referenceType: 'LoanDisbursement',
        lines: [
          { accountId: 'coa_01_001_0004', accountCode: '01-001-0004', accountName: 'Employee Advances & Loans', debit: 390000, credit: 0, memo: 'Employee advances receivable' },
          { accountId: 'coa_01_001_0003', accountCode: '01-001-0003', accountName: 'HBL Corporate Reserve PKR', debit: 0, credit: 390000, memo: 'Disbursed from HBL' },
        ],
        totalDebit: 390000,
        totalCredit: 390000,
        status: 'Posted',
      },
    ];

    for (const je of journalSeed) {
      const { id: jeId, ...jeFields } = je;
      await upsertSeed(batch2, 'journalEntries', jeId, jeFields, false);
    }

    const attendanceSeed = [
      { id: 'att_01', employeeId: 'emp_001', employeeName: 'David Chen', date: '2026-11-18', checkIn: '08:52', checkOut: '17:45', biometricTerminal: 'ZK-BioGate-HQ-01', verificationMethod: 'Fingerprint', hoursWorked: 8.8, overtimeHours: 0.8, status: 'Present' },
      { id: 'att_02', employeeId: 'emp_002', employeeName: 'Sarah Jenkins', date: '2026-11-18', checkIn: '09:04', checkOut: '18:30', biometricTerminal: 'ZK-BioGate-HQ-01', verificationMethod: 'FaceID', hoursWorked: 9.4, overtimeHours: 1.4, status: 'Present' },
      { id: 'att_03', employeeId: 'emp_003', employeeName: 'Claire Thornton', date: '2026-11-18', checkIn: '08:48', checkOut: '17:15', biometricTerminal: 'ZK-BioGate-HQ-02', verificationMethod: 'Fingerprint', hoursWorked: 8.4, overtimeHours: 0.4, status: 'Present' },
      { id: 'att_04', employeeId: 'emp_004', employeeName: 'Omar Farooq', date: '2026-11-18', checkIn: '09:38', checkOut: '19:10', biometricTerminal: 'FaceID-Remote-01', verificationMethod: 'FaceID', hoursWorked: 9.5, overtimeHours: 1.5, status: 'Late' },
      { id: 'att_05', employeeId: 'emp_005', employeeName: 'Hannah Brooks', date: '2026-11-18', checkIn: '09:00', checkOut: '18:00', biometricTerminal: 'ZK-BioGate-HQ-02', verificationMethod: 'RFID', hoursWorked: 9.0, overtimeHours: 1.0, status: 'Present' },
    ];

    for (const a of attendanceSeed) {
      const { id: attId, ...attFields } = a;
      await upsertSeed(batch2, 'attendance', attId, attFields, false);
    }

    const loansSeed = [
      {
        id: 'loan_001',
        employeeId: 'emp_004',
        employeeName: 'Omar Farooq',
        loanType: 'Salary Advance',
        principalAmount: 160000,
        monthlyInstallment: 40000,
        remainingBalance: 120000,
        disbursedAccountId: 'coa_01_001_0003',
        issueDate: '2026-10-05',
        reason: 'Relocation deposit advance (4 monthly installments)',
        status: 'Active',
      },
      {
        id: 'loan_002',
        employeeId: 'emp_005',
        employeeName: 'Hannah Brooks',
        loanType: 'Equipment Loan',
        principalAmount: 270000,
        monthlyInstallment: 45000,
        remainingBalance: 270000,
        disbursedAccountId: 'coa_01_001_0003',
        issueDate: '2026-11-05',
        reason: 'Workstation & home lab test rack purchase',
        status: 'Active',
      },
    ];

    for (const l of loansSeed) {
      const { id: loanId, ...loanFields } = l;
      await upsertSeed(batch2, 'employeeLoans', loanId, loanFields, true);
    }

    const payrollSeed = [
      {
        id: 'pay_2026_10_001',
        period: '2026-10',
        employeeId: 'emp_001',
        employeeName: 'David Chen',
        baseSalary: 450000,
        overtimeHours: 6,
        overtimePay: 25200,
        absenceDeduction: 0,
        loanDeduction: 0,
        netPay: 475200,
        paidAccountId: 'coa_01_001_0002',
        status: 'Paid',
        paidAt: '2026-10-31T17:00:00Z',
      },
      {
        id: 'pay_2026_10_004',
        period: '2026-10',
        employeeId: 'emp_004',
        employeeName: 'Omar Farooq',
        baseSalary: 260000,
        overtimeHours: 10,
        overtimePay: 24750,
        absenceDeduction: 0,
        loanDeduction: 40000,
        loanId: 'loan_001',
        netPay: 244750,
        paidAccountId: 'coa_01_001_0002',
        status: 'Paid',
        paidAt: '2026-10-31T17:00:00Z',
      },
    ];

    for (const p of payrollSeed) {
      const { id: payId, ...payFields } = p;
      await upsertSeed(batch2, 'payrolls', payId, payFields, true);
    }

    await batch2.commit();

    // BATCH 3: Milestones, Allocations, Payments, Reminder Logs
    const batch3 = writeBatch(db);

    const milestonesSeed = [
      {
        id: 'ms_01',
        projectId: 'proj_fleet_erp',
        customerId: 'coa_01_002_0001',
        title: 'M1: Telemetry Ingestion Pipeline & Auth Gateway',
        deliverables: 'MQTT broker, GPS ingestion service, SSO',
        dueDate: '2026-08-15',
        billingAmount: 950000,
        status: 'Billed',
        invoiceId: 'inv_2026_101',
      },
      {
        id: 'ms_02',
        projectId: 'proj_fleet_erp',
        customerId: 'coa_01_002_0001',
        title: 'M2: Automated Customs EDI & Carrier Portal',
        deliverables: 'EDI 214/210 parser, carrier portal UI',
        dueDate: '2026-11-25',
        billingAmount: 1125000,
        status: 'Completed',
      },
      {
        id: 'ms_03',
        projectId: 'proj_fleet_erp',
        customerId: 'coa_01_002_0001',
        title: 'M3: Predictive Route Optimization & Production Go-Live',
        deliverables: 'Load optimization engine, cutover runbook',
        dueDate: '2026-12-20',
        billingAmount: 1125000,
        status: 'In Progress',
      },
      {
        id: 'ms_04',
        projectId: 'proj_indus_core',
        customerId: 'coa_01_002_0002',
        title: 'M1: Double-Entry Settlement Core & Audit Trail',
        deliverables: 'Ledger API, immutable audit stream',
        dueDate: '2026-10-18',
        billingAmount: 1200000,
        status: 'Billed',
        invoiceId: 'inv_2026_102',
      },
      {
        id: 'ms_05',
        projectId: 'proj_shifa_portal',
        customerId: 'coa_01_002_0003',
        title: 'M1: Patient Cohort & Lab Sample Barcoding',
        deliverables: 'HL7 FHIR adapter, cohort screening grid',
        dueDate: '2026-11-30',
        billingAmount: 650000,
        status: 'Completed',
      },
    ];

    for (const m of milestonesSeed) {
      const { id: msId, ...msFields } = m;
      await upsertSeed(batch3, 'milestones', msId, msFields, true);
    }

    const allocationsSeed = [
      { id: 'alloc_01', projectId: 'proj_fleet_erp', projectName: 'Fleet Telemetry & Customs Dispatch ERP', employeeId: 'emp_002', employeeName: 'Sarah Jenkins', roleOnProject: 'Lead Architect', allocationPct: 60, hourlyRate: 4500, startDate: '2026-06-01', endDate: '2026-12-20', status: 'Active' },
      { id: 'alloc_02', projectId: 'proj_fleet_erp', projectName: 'Fleet Telemetry & Customs Dispatch ERP', employeeId: 'emp_004', employeeName: 'Omar Farooq', roleOnProject: 'Senior Full-Stack', allocationPct: 75, hourlyRate: 3200, startDate: '2026-06-01', endDate: '2026-12-20', status: 'Active' },
      { id: 'alloc_03', projectId: 'proj_indus_core', projectName: 'Treasury Settlement Ledger API', employeeId: 'emp_002', employeeName: 'Sarah Jenkins', roleOnProject: 'Security Reviewer', allocationPct: 40, hourlyRate: 4500, startDate: '2026-07-15', endDate: '2026-11-30', status: 'Active' },
      { id: 'alloc_04', projectId: 'proj_indus_core', projectName: 'Treasury Settlement Ledger API', employeeId: 'emp_005', employeeName: 'Hannah Brooks', roleOnProject: 'SRE & Load Testing', allocationPct: 65, hourlyRate: 2900, startDate: '2026-07-15', endDate: '2026-11-30', status: 'Active' },
      { id: 'alloc_05', projectId: 'proj_shifa_portal', projectName: 'Clinical Lab Diagnostic Portal', employeeId: 'emp_001', employeeName: 'David Chen', roleOnProject: 'Delivery Director', allocationPct: 35, hourlyRate: 5200, startDate: '2026-08-20', endDate: '2027-01-15', status: 'Active' },
      { id: 'alloc_06', projectId: 'proj_shifa_portal', projectName: 'Clinical Lab Diagnostic Portal', employeeId: 'emp_004', employeeName: 'Omar Farooq', roleOnProject: 'UI Portal Engineer', allocationPct: 25, hourlyRate: 3200, startDate: '2026-08-20', endDate: '2027-01-15', status: 'Active' },
    ];

    for (const al of allocationsSeed) {
      const { id: alId, ...alFields } = al;
      await upsertSeed(batch3, 'allocations', alId, alFields, true);
    }

    const paymentsSeed = [
      {
        id: 'pmt_01',
        invoiceId: 'inv_2026_102',
        invoiceNumber: 'INV-2026-102',
        customerId: 'coa_01_002_0002',
        customerName: 'Indus FinTech Solutions',
        accountId: 'coa_01_001_0002',
        accountName: 'Meezan Bank Operating PKR',
        amount: 320000,
        paymentDate: '2026-10-25',
        method: 'Bank Transfer',
        reference: 'IBFT-IFS-88412',
        notes: 'Full settlement for Quarterly Backend & Year Closing',
      },
      {
        id: 'pmt_02',
        invoiceId: 'inv_2026_101',
        invoiceNumber: 'INV-2026-101',
        customerId: 'coa_01_002_0001',
        customerName: 'Crescent Logistics (Pvt) Ltd',
        accountId: 'coa_01_001_0002',
        accountName: 'Meezan Bank Operating PKR',
        amount: 623750,
        paymentDate: '2026-10-18',
        method: 'Bank Transfer',
        reference: 'IBFT-CLG-4019',
        notes: 'Partial tranche 1 received',
      },
      {
        id: 'pmt_03',
        invoiceId: 'inv_2026_103',
        invoiceNumber: 'INV-2026-103',
        customerId: 'coa_01_002_0003',
        customerName: 'Al-Shifa Diagnostics Network',
        accountId: 'coa_01_001_0003',
        accountName: 'HBL Corporate Reserve PKR',
        amount: 160000,
        paymentDate: '2026-11-08',
        method: 'Bank Transfer',
        reference: 'IBFT-ASD-1190',
        notes: 'Initial deposit against M1 clinical portal',
      },
    ];

    for (const pm of paymentsSeed) {
      const { id: pmId, ...pmFields } = pm;
      await upsertSeed(batch3, 'payments', pmId, pmFields, false);
    }

    await upsertSeed(
      batch3,
      'reminderLogs',
      'rem_01',
      {
        invoiceId: 'inv_2026_101',
        invoiceNumber: 'INV-2026-101',
        customerId: 'coa_01_002_0001',
        customerName: 'Crescent Logistics (Pvt) Ltd',
        recipientEmail: 'billing@crescentlogistics.pk',
        subject: 'Payment Reminder: Invoice INV-2026-101 (PKR 400,000.00 Outstanding)',
        bodyPreview: 'Dear Bilal Siddiqui, your balance of PKR 400,000.00 (including prior balance carry-forward) on INV-2026-101 is past due as of 2026-10-15.',
        triggerType: 'Automated Schedule',
        sentAt: '2026-11-10T09:30:00Z',
        status: 'Dispatched',
      },
      false
    );

    await batch3.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'workspace-seed');
  }
}
