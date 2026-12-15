export type ModuleKey =
  | 'dashboard'
  | 'inbox'
  | 'accounting'
  | 'cash_book'
  | 'bank_book'
  | 'journal_entries'
  | 'services'
  | 'proposals'
  | 'agreements'
  | 'projects'
  | 'subscriptions'
  | 'invoicing'
  | 'unpost'
  | 'hr_payroll'
  | 'todos'
  | 'rbac';

export type PermissionAction = 'view' | 'create' | 'edit' | 'delete' | 'approve';

export type ModulePermissions = Record<PermissionAction, boolean>;
export type RolePermissionsMap = Record<ModuleKey, ModulePermissions>;

export interface Role {
  id: string;
  name: string;
  description?: string;
  isSystem: boolean;
  permissions: RolePermissionsMap;
  ownerUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface StaffUser {
  id: string;
  uid: string;
  username?: string;
  email: string;
  displayName: string;
  roleId: string;
  roleName: string;
  department?: string;
  status: 'active' | 'suspended';
  credentialId?: string;
  workspaceOwnerUid?: string;
  ownerUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type LoyaltyTier = 'Gold' | 'Silver' | 'Bronze';
export type CustomerStatus = 'Active' | 'On Hold' | 'Blacklisted' | 'Archived';

export interface Customer {
  id: string;
  code?: string;
  companyName: string;
  contactPerson: string;
  contactDesignation?: string;
  logoUrl?: string;
  email: string;
  mobile: string;
  phone?: string;
  address?: string;
  taxId?: string;
  openingBalance: number;
  totalSpent: number;
  loyaltyTier: LoyaltyTier;
  loyaltyPoints?: number;
  status: CustomerStatus;
  blacklistReason?: string;
  blacklistedAt?: string;
  blacklistedByName?: string;
  balance?: number;
  ownerUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type ServiceType =
  | 'Visit'
  | 'Year Closing'
  | 'Monthly Backend'
  | 'Quarterly Backend'
  | 'Yearly Backend Support';

export interface ServiceItem {
  id: string;
  itemCode: string;
  itemName: string;
  itemCategory: string;
  serviceType: ServiceType;
  description?: string;
  rate: number;
  isApplicationLicense: boolean;
  agreementDescription?: string;
  termsAndConditions?: string;
  status: 'Active' | 'Inactive';
  ownerUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type SupportModel =
  | 'Dedicated SLA 24/7'
  | 'Managed Cloud Retainer'
  | 'Standard Business Hours'
  | 'On-Demand T&M';

export type ProjectType =
  | 'Desktop'
  | 'Cloud'
  | 'Mobile'
  | 'Web'
  | 'Hybrid'
  | 'API & Backend';

export interface ProjectDefinition {
  id: string;
  projectCode: string;
  name: string;
  projectType: ProjectType;
  description?: string;
  defaultSupportModel: SupportModel;
  defaultMonthlyFee: number;
  defaultContractValue: number;
  status: 'Active' | 'Archived';
  ownerUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Project {
  id: string;
  projectDefId?: string;
  customerId: string;
  customerName: string;
  code: string;
  name: string;
  projectType?: ProjectType;
  supportModel: SupportModel;
  supportMonthlyFee: number;
  slaResponseHours?: number;
  contractValue: number;
  startDate?: string;
  targetDate?: string;
  status: 'Planning' | 'In Progress' | 'UAT' | 'Completed' | 'On Hold';
  progress: number;
  description?: string;
  ownerUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Milestone {
  id: string;
  projectId: string;
  customerId: string;
  title: string;
  deliverables?: string;
  dueDate: string;
  billingAmount: number;
  status: 'Pending' | 'In Progress' | 'Completed' | 'Billed';
  invoiceId?: string;
  ownerUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Allocation {
  id: string;
  projectId: string;
  projectName: string;
  employeeId: string;
  employeeName: string;
  roleOnProject: string;
  allocationPct: number;
  hourlyRate?: number;
  startDate?: string;
  endDate?: string;
  status: 'Active' | 'Planned' | 'Released';
  ownerUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type BillingCycle = 'Monthly' | 'Quarterly' | 'Yearly';

export interface Subscription {
  id: string;
  customerId: string;
  customerName: string;
  projectId?: string;
  planName: string;
  billingCycle: BillingCycle;
  amount: number;
  supportTier?: string;
  startDate?: string;
  nextBillingDate: string;
  autoRenew: boolean;
  status: 'Active' | 'Paused' | 'Cancelled';
  ownerUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type InvoiceBillingMode = 'service' | 'employee_hours' | 'combined';

export interface InvoiceLineItem {
  lineType?: 'service' | 'employee_hours';
  serviceItemId?: string;
  serviceType?: string;
  employeeId?: string;
  employeeCode?: string;
  employeeName?: string;
  employeeDesignation?: string;
  roleOnProject?: string;
  periodFrom?: string;
  periodTo?: string;
  taskDetails?: string;
  workingHours?: number;
  hourlyRate?: number;
  description: string;
  qty: number;
  unitPrice: number;
  total: number;
}

export interface InvoiceBankAccountInfo {
  id: string;
  bankName: string;
  accountTitle: string;
  accountNumber: string;
  iban?: string;
  branchName?: string;
}

export interface CompanyBankAccount {
  id: string;
  bankName: string;
  accountTitle: string;
  accountNumber: string;
  iban?: string;
  branchName?: string;
  isDefault: boolean;
  status: 'Active' | 'Inactive';
  ownerUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Invoice {
  id: string;
  invoiceNumber: string;
  customerId: string;
  customerName: string;
  projectId?: string;
  subscriptionId?: string;
  billingMode?: InvoiceBillingMode;
  issueDate: string;
  dueDate: string;
  lineItems: InvoiceLineItem[];
  includePreviousBalance: boolean;
  previousBalanceAmount: number;
  discountType: 'Percentage' | 'Fixed';
  discountValue: number;
  discountAmount: number;
  taxRate?: number;
  taxAmount?: number;
  subtotal: number;
  totalAmount: number;
  paidAmount: number;
  balanceDue: number;
  status: 'Draft' | 'Sent' | 'Partial' | 'Paid' | 'Overdue';
  isPosted?: boolean;
  postedJournalEntryId?: string;
  postedAt?: string;
  lastReminderSentAt?: string;
  reminderCount?: number;
  showBankAccounts?: boolean;
  paymentBankAccounts?: InvoiceBankAccountInfo[];
  agreementDescription?: string;
  termsAndConditions?: string;
  notes?: string;
  ownerUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Payment {
  id: string;
  invoiceId: string;
  invoiceNumber: string;
  customerId: string;
  customerName: string;
  accountId: string;
  accountName: string;
  amount: number;
  paymentDate: string;
  method: 'Bank Transfer' | 'Cash' | 'Card' | 'Wire' | 'Check';
  reference?: string;
  notes?: string;
  ownerUid: string;
  createdAt?: unknown;
}

export interface ReminderLog {
  id: string;
  invoiceId: string;
  invoiceNumber: string;
  customerId: string;
  customerName: string;
  recipientEmail: string;
  subject: string;
  bodyPreview?: string;
  triggerType: 'Automated Schedule' | 'Manual Dispatch';
  sentAt: string;
  status: 'Queued' | 'Dispatched';
  ownerUid: string;
  createdAt?: unknown;
}

export type AccountType = 'Asset' | 'Liability' | 'Equity' | 'Revenue' | 'Expense';
export type AccountSubType = 'Group' | 'Cash' | 'Bank' | 'Customer' | 'Receivable' | 'Payable' | 'Standard';

export interface Account {
  id: string;
  code: string;
  name: string;
  level: 1 | 2 | 3;
  accountType: AccountType;
  subType: AccountSubType;
  parentId?: string;
  normalBalance: 'Debit' | 'Credit';
  balance: number;
  isSystem: boolean;
  // Unified Customer-in-Chart-of-Accounts columns (when subType === 'Customer')
  contactPerson?: string;
  contactDesignation?: string;
  logoUrl?: string;
  email?: string;
  mobile?: string;
  phone?: string;
  address?: string;
  taxId?: string;
  openingBalance?: number;
  totalSpent?: number;
  loyaltyTier?: LoyaltyTier;
  loyaltyPoints?: number;
  customerStatus?: CustomerStatus;
  blacklistReason?: string;
  blacklistedAt?: string;
  blacklistedByName?: string;
  ownerUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface JournalLine {
  accountId: string;
  accountCode: string;
  accountName: string;
  debit: number;
  credit: number;
  memo?: string;
  lcNo?: string;
  referenceNo?: string;
  clrNo?: string;
}

export interface JournalEntry {
  id: string;
  entryNumber: string;
  entryDate: string;
  description: string;
  referenceType:
    | 'Manual'
    | 'ServiceInvoice'
    | 'InvoicePayment'
    | 'CashVoucher'
    | 'BankTransfer'
    | 'Payroll'
    | 'LoanDisbursement'
    | 'Subscription';
  referenceId?: string;
  lines: JournalLine[];
  totalDebit: number;
  totalCredit: number;
  status: 'Posted' | 'Reversed';
  ownerUid: string;
  createdAt?: unknown;
}

export interface Employee {
  id: string;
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
  avatarUrl?: string;
  bloodGroup?: string;
  shiftStart?: string;
  shiftEnd?: string;
  assignedLocationName?: string;
  mobileLoginEnabled?: boolean;
  mobileUsername?: string;
  mobileLoginEmail?: string;
  mobileAuthUid?: string;
  mobilePin?: string;
  status: 'Active' | 'On Leave' | 'Terminated';
  ownerUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AttendanceLog {
  id: string;
  employeeId: string;
  employeeName: string;
  employeeEmail?: string;
  date: string;
  checkIn?: string;
  checkOut?: string;
  punchInTimeIso?: string;
  punchOutTimeIso?: string;
  punchInLat?: number;
  punchInLng?: number;
  punchOutLat?: number;
  punchOutLng?: number;
  punchInDistanceMeters?: number;
  punchOutDistanceMeters?: number;
  punchInAccuracyMeters?: number;
  punchOutAccuracyMeters?: number;
  punchInLocationStatus?: 'At Office' | 'Outside' | 'No GPS';
  punchOutLocationStatus?: 'At Office' | 'Outside' | 'No GPS';
  punchOutReason?: string;
  locationLabel?: string;
  offlineLogged?: boolean;
  syncedAtIso?: string;
  biometricTerminal: string;
  verificationMethod: 'Fingerprint' | 'FaceID' | 'RFID' | 'Mobile GPS';
  hoursWorked: number;
  overtimeHours: number;
  status: 'Present' | 'Late' | 'Half-Day' | 'Absent' | 'On Leave';
  ownerUid: string;
  createdAt?: unknown;
}

export interface EmployeeLoan {
  id: string;
  employeeId: string;
  employeeName: string;
  employeeEmail?: string;
  loanType: 'Salary Advance' | 'Personal Loan' | 'Equipment Loan';
  principalAmount: number;
  monthlyInstallment: number;
  remainingBalance: number;
  disbursedAccountId?: string;
  loanAccountId?: string;
  issueDate: string;
  reason?: string;
  status: 'Requested' | 'Active' | 'Settled' | 'Rejected';
  ownerUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PayrollRun {
  id: string;
  period: string;
  employeeId: string;
  employeeName: string;
  employeeEmail?: string;
  baseSalary: number;
  overtimeHours: number;
  overtimePay: number;
  absenceDeduction: number;
  loanDeduction: number;
  loanId?: string;
  netPay: number;
  paidAccountId?: string;
  salaryAccountId?: string;
  status: 'Draft' | 'Approved' | 'Paid';
  paidAt?: string;
  ownerUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type HrLetterType =
  | 'offer'
  | 'appointment'
  | 'confirmation'
  | 'salary_certificate'
  | 'experience';

export const HR_LETTER_TYPES: {
  key: HrLetterType;
  label: string;
  docTitle: string;
  usesCandidateInput: boolean;
  usesAcceptanceSeparator: boolean;
}[] = [
  {
    key: 'offer',
    label: 'Offer Letter',
    docTitle: 'OFFER OF EMPLOYMENT',
    usesCandidateInput: true,
    usesAcceptanceSeparator: true,
  },
  {
    key: 'appointment',
    label: 'Appointment Letter',
    docTitle: 'APPOINTMENT LETTER',
    usesCandidateInput: false,
    usesAcceptanceSeparator: true,
  },
  {
    key: 'confirmation',
    label: 'Confirmation Letter',
    docTitle: 'CONFIRMATION OF EMPLOYMENT',
    usesCandidateInput: false,
    usesAcceptanceSeparator: false,
  },
  {
    key: 'salary_certificate',
    label: 'Salary Certificate',
    docTitle: 'SALARY CERTIFICATE',
    usesCandidateInput: false,
    usesAcceptanceSeparator: false,
  },
  {
    key: 'experience',
    label: 'Experience Letter',
    docTitle: 'EXPERIENCE & SERVICE CERTIFICATE',
    usesCandidateInput: false,
    usesAcceptanceSeparator: false,
  },
];

export interface HrLetterConfig {
  id: string;
  signerName: string;
  signerTitle: string;
  signatureDataUrl?: string;
  stampDataUrl?: string;
  showDigitalSignature?: boolean;
  showCompanyStamp?: boolean;
  templates: Record<HrLetterType, string>;
  updatedByUid: string;
  updatedByName: string;
  ownerUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface HrLetter {
  id: string;
  letterNumber: string;
  letterType: HrLetterType;
  letterTitle: string;
  employeeId?: string;
  empCode?: string;
  recipientName: string;
  recipientEmail?: string;
  position: string;
  department: string;
  joiningDate: string;
  monthlySalary?: number;
  salaryInWords?: string;
  showSalary?: boolean;
  issueDate: string;
  bodyText: string;
  bodyAboveSignature: string;
  acceptanceBelowSignature?: string;
  signerName: string;
  signerTitle: string;
  signatureDataUrl?: string;
  stampDataUrl?: string;
  showDigitalSignature?: boolean;
  showCompanyStamp?: boolean;
  issuedByUid: string;
  issuedByName: string;
  issuedByEmail: string;
  updatedByUid?: string;
  updatedByName?: string;
  ownerUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type AuditLogCategory = 'hr_letter' | 'hr_letter_config' | 'rbac';
export type AuditLogAction =
  | 'LETTER_ISSUED'
  | 'LETTER_UPDATED'
  | 'WORDING_UPDATED'
  | 'WORDING_REVERTED'
  | 'SIGNER_UPDATED';

export interface AuditLog {
  id: string;
  category: AuditLogCategory;
  action: AuditLogAction;
  targetId: string;
  targetLabel: string;
  summary: string;
  details?: string;
  actorUid: string;
  actorName: string;
  actorEmail: string;
  timestampIso: string;
  ownerUid: string;
  createdAt?: unknown;
}

export interface LeaveType {
  id: string;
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
  ownerUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface LeaveAssignment {
  id: string;
  employeeId: string;
  employeeName: string;
  employeeEmail?: string;
  leaveTypeId: string;
  leaveCode: string;
  leaveName: string;
  year: number;
  allocatedDays: number;
  carryForwardDays: number;
  isUnlimited: boolean;
  status: 'Active' | 'Suspended';
  notes?: string;
  ownerUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface EmployeeLeave {
  id: string;
  employeeId: string;
  employeeName: string;
  employeeEmail?: string;
  leaveTypeId: string;
  leaveCode: string;
  leaveName: string;
  year: number;
  startDate: string;
  endDate: string;
  isHalfDay: boolean;
  halfDaySession?: 'First Half' | 'Second Half';
  daysCount: number;
  isPaid: boolean;
  reason?: string;
  status: 'Pending' | 'Approved' | 'Rejected' | 'Cancelled';
  approvedBy?: string;
  ownerUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface HrMobileConfig {
  id: string;
  companyName: string;
  officeName: string;
  officeLat: number;
  officeLng: number;
  geofenceRadiusMeters: number;
  defaultShiftStart: string;
  defaultShiftEnd: string;
  allowOfflinePunch: boolean;
  updatedByUid: string;
  updatedByName: string;
  ownerUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CompanyProfile {
  id: string;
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
  updatedByUid: string;
  updatedByName: string;
  ownerUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AuthBootstrapMeta {
  id: string;
  initialized: boolean;
  adminUid: string;
  adminUsername: string;
  adminEmail: string;
  workspaceOwnerUid: string;
  createdAt?: unknown;
}

export interface AppCredential {
  id: string;
  username: string;
  userType: 'staff' | 'employee';
  targetId: string;
  displayName: string;
  roleId?: string;
  roleName?: string;
  department?: string;
  passwordSalt: string;
  passwordHash: string;
  isActive: boolean;
  workspaceOwnerUid: string;
  ownerUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AppSession {
  credentialId: string;
  username: string;
  userType: 'staff' | 'employee';
  targetId: string;
  displayName: string;
  roleId?: string;
  roleName?: string;
  department?: string;
}

export interface EmployeeClaimLine {
  id: string;
  category: string;
  description: string;
  amount: number;
}

export interface EmployeeClaim {
  id: string;
  claimNumber: string;
  employeeId: string;
  employeeName: string;
  employeeEmail?: string;
  title: string;
  claimDate: string;
  totalAmount: number;
  lines: EmployeeClaimLine[];
  receiptPhoto?: string;
  notes?: string;
  status: 'Waiting' | 'Approved' | 'Paid' | 'Rejected' | 'Withdrawn';
  approvedBy?: string;
  approvedAt?: string;
  paidAt?: string;
  ownerUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type ProposalType =
  | 'Desktop Application'
  | 'Cloud Application'
  | 'Application Extension';

export type ProposalStatus =
  | 'Draft'
  | 'Sent'
  | 'Revision Requested'
  | 'Approved'
  | 'Converted'
  | 'Rejected';

export type AgreementStatus =
  | 'Pending Signature'
  | 'Active Signed'
  | 'Completed'
  | 'Terminated';

export interface ProposalLineItem {
  id: string;
  title: string;
  description?: string;
  qty: number;
  unitPrice: number;
  total: number;
}

export interface ProposalRevisionSnapshot {
  version: number;
  savedAtIso: string;
  savedByUid: string;
  savedByName: string;
  changeNote?: string;
  proposalType: ProposalType;
  title: string;
  customerName: string;
  contactPerson: string;
  contactDesignation?: string;
  deploymentTimeframe: string;
  subtotal: number;
  gstEnabled: boolean;
  gstRate: number;
  gstAmount: number;
  whtEnabled: boolean;
  whtRate: number;
  whtAmount: number;
  whtMode?: 'Add' | 'Deduct';
  totalAmount: number;
  status: ProposalStatus;
  scopeSummary: string;
  deliverables: string;
  paymentTerms: string;
  termsAndConditions: string;
  lineItems: ProposalLineItem[];
}

export interface Proposal {
  id: string;
  proposalNumber: string;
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
  subtotal: number;
  gstEnabled: boolean;
  gstRate: number;
  gstAmount: number;
  whtEnabled: boolean;
  whtRate: number;
  whtAmount: number;
  whtMode?: 'Add' | 'Deduct';
  totalAmount: number;
  paymentTerms: string;
  termsAndConditions: string;
  showBankAccounts?: boolean;
  paymentBankAccounts?: InvoiceBankAccountInfo[];
  currentVersion: number;
  revisions: ProposalRevisionSnapshot[];
  status: ProposalStatus;
  approvedAt?: string;
  approvedByName?: string;
  agreementId?: string;
  agreementNumber?: string;
  ownerUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ProposalDraftTemplate {
  id: string;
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
  isDefault: boolean;
  updatedByName: string;
  ownerUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Agreement {
  id: string;
  agreementNumber: string;
  proposalId: string;
  proposalNumber: string;
  proposalVersion: number;
  proposalType: ProposalType;
  title: string;
  agreementDate: string;
  effectiveDate: string;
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
  scopeSummary: string;
  deliverables: string;
  deploymentTimeframe: string;
  lineItems: ProposalLineItem[];
  subtotal: number;
  gstEnabled: boolean;
  gstRate: number;
  gstAmount: number;
  whtEnabled: boolean;
  whtRate: number;
  whtAmount: number;
  whtMode?: 'Add' | 'Deduct';
  totalAmount: number;
  paymentTerms: string;
  termsAndConditions: string;
  legalClauses: string;
  showBankAccounts?: boolean;
  paymentBankAccounts?: InvoiceBankAccountInfo[];
  companySignerName: string;
  companySignerTitle: string;
  clientSignerName: string;
  clientSignerDesignation?: string;
  status: AgreementStatus;
  linkedProjectId?: string;
  linkedInvoiceId?: string;
  ownerUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type TodoPriority = 'Low' | 'Medium' | 'High' | 'Urgent';
export type TodoCategory =
  | 'General'
  | 'Invoicing'
  | 'Project'
  | 'HR & Payroll'
  | 'Client Follow-Up'
  | 'Compliance';
export type TodoStatus = 'Pending' | 'In Progress' | 'Completed';

export const DEFAULT_TODO_TASK_TYPES = [
  'No type',
  'Call',
  'Visit or meeting',
  'Follow up',
  'Payment recovery',
  'Payment to make',
  'Cheque',
  'Delivery',
  'Reminder',
  'Other',
] as const;

export type TodoTaskType = (typeof DEFAULT_TODO_TASK_TYPES)[number] | string;

export interface TodoItem {
  id: string;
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
  notifyAtIso?: string;
  notifiedAt?: string;
  snoozedUntilIso?: string;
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
  completedAt?: string;
  createdByName?: string;
  ownerUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface NotificationPrefs {
  browserPushEnabled: boolean;
  soundEnabled: boolean;
  invoiceUpcomingDays: number;
  dismissedInvoiceDateMap: Record<string, string>;
}

export function computeTodoNotifyAtIso(
  dueDate: string,
  dueTime?: string,
  notifyBeforeMinutes = 0
): string | undefined {
  if (!dueDate) return undefined;
  const cleanTime = dueTime && /^\d{2}:\d{2}$/.test(dueTime) ? dueTime : '09:00';
  const dt = new Date(`${dueDate}T${cleanTime}:00`);
  if (Number.isNaN(dt.getTime())) return undefined;
  const mins = Math.max(0, Number(notifyBeforeMinutes) || 0);
  dt.setMinutes(dt.getMinutes() - mins);
  return dt.toISOString();
}

export const MODULE_LABELS: { key: ModuleKey; label: string }[] = [
  { key: 'dashboard', label: 'Analytics Dashboard' },
  { key: 'inbox', label: 'Inbox & Social Import' },
  { key: 'todos', label: 'To-Do & Notifications' },
  { key: 'accounting', label: 'Chart of Accounts & Customers' },
  { key: 'cash_book', label: 'Cash Book' },
  { key: 'bank_book', label: 'Bank Book' },
  { key: 'journal_entries', label: 'Journal Entries' },
  { key: 'services', label: 'Service Item List' },
  { key: 'proposals', label: 'Proposals & Master Drafts' },
  { key: 'agreements', label: 'Agreements & Contracts' },
  { key: 'projects', label: 'Projects & Allocation' },
  { key: 'subscriptions', label: 'Subscription Billing' },
  { key: 'invoicing', label: 'Service Invoices & Reminders' },
  { key: 'unpost', label: 'Un-Post Forms & Vouchers' },
  { key: 'hr_payroll', label: 'HR, Biometric & Payroll' },
  { key: 'rbac', label: 'Settings · Users & Rights' },
];

export function isInvoicePosted(inv: Invoice, journalEntries?: JournalEntry[]): boolean {
  if (typeof inv.isPosted === 'boolean') return inv.isPosted;
  if (inv.status === 'Draft') return false;
  if (journalEntries && journalEntries.some((je) => je.referenceId === inv.id && je.status === 'Posted')) {
    return true;
  }
  return true;
}

export function classifyCashBankRole(a: Account): 'Cash' | 'Bank' | null {
  if (Number(a.level) !== 3) return null;
  if (a.subType === 'Cash') return 'Cash';
  if (a.subType === 'Bank') return 'Bank';
  if (a.accountType !== 'Asset') return null;

  const lowerName = (a.name || '').toLowerCase();
  const isUnderLiquidGroup =
    a.parentId === 'coa_01_001_0000' || (a.code || '').startsWith('01-001-');
  const isBankNamed =
    /\b(bank|meezan|hbl|ubl|mcb|faysal|habib|allied|alfalah|askari|islami|soneri|jazzcash|easypaisa|sadapay|nayapay|iban)\b/i.test(
      lowerName
    );
  const isCashNamed = /\b(cash|cashbook|cash book|petty|till|chest|counter)\b/i.test(
    lowerName
  );
  const isAdvanceOrLoan = /\b(advance|loan|receivable|salary)\b/i.test(lowerName);

  if (a.subType === 'Standard' || !a.subType) {
    if (isBankNamed) return 'Bank';
    if (isCashNamed) return 'Cash';
    if (isUnderLiquidGroup && !isAdvanceOrLoan) return 'Cash';
  }
  return null;
}

export function resolveAccountLiveBalance(
  acc: Account,
  journalEntries: JournalEntry[] = []
): number {
  if (
    acc.balance !== undefined &&
    acc.balance !== null &&
    Number.isFinite(Number(acc.balance))
  ) {
    return Number(acc.balance);
  }
  let delta = 0;
  for (const je of journalEntries) {
    if (je.status === 'Reversed') continue;
    for (const ln of je.lines) {
      if (ln.accountId === acc.id || (acc.code && ln.accountCode === acc.code)) {
        const d = Number(ln.debit) || 0;
        const c = Number(ln.credit) || 0;
        delta += acc.normalBalance === 'Credit' ? c - d : d - c;
      }
    }
  }
  return Number(((Number(acc.openingBalance) || 0) + delta).toFixed(2));
}

export function computeLoyaltyTier(totalSpentPkr: number): LoyaltyTier {
  if (totalSpentPkr >= 2500000) return 'Gold';
  if (totalSpentPkr >= 750000) return 'Silver';
  return 'Bronze';
}

export function formatCurrency(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  const abs = Math.abs(safe);
  const formatted = new Intl.NumberFormat('en-PK', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(abs);
  return safe < 0 ? `-PKR ${formatted}` : `PKR ${formatted}`;
}

export function formatCompactCurrency(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  const abs = Math.abs(safe);
  if (abs >= 1000000) {
    return `${safe < 0 ? '-' : ''}PKR ${(abs / 1000000).toFixed(2)}M`;
  }
  if (abs >= 100000) {
    return `${safe < 0 ? '-' : ''}PKR ${(abs / 1000).toFixed(0)}K`;
  }
  const formatted = new Intl.NumberFormat('en-PK', {
    maximumFractionDigits: 0,
  }).format(abs);
  return safe < 0 ? `-PKR ${formatted}` : `PKR ${formatted}`;
}

export const SUBSCRIPTION_DUE_DAYS = 10;

export function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export function addDaysIso(dateStr: string, days: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec((dateStr || '').trim());
  if (!match) {
    const base = new Date();
    base.setUTCDate(base.getUTCDate() + days);
    return base.toISOString().slice(0, 10);
  }
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  return new Date(Date.UTC(year, month, day + days)).toISOString().slice(0, 10);
}

/**
 * Generates the next Chart of Accounts code in XX-YYY-ZZZZ format
 * based on the selected parent account and existing sibling codes.
 */
export function suggestNextAccountCode(
  accounts: Account[],
  level: 2 | 3,
  parentId: string
): string {
  const parent = accounts.find((a) => a.id === parentId);
  if (!parent) {
    return level === 2 ? '01-001-0000' : '01-001-0001';
  }

  const parts = parent.code.split('-');
  const l1Seg = (parts[0] || '01').padStart(2, '0');
  const l2Seg = (parts[1] || '001').padStart(3, '0');
  const siblings = accounts.filter((a) => a.parentId === parent.id && a.level === level);

  if (level === 2) {
    let maxL2 = 0;
    for (const sib of siblings) {
      const sParts = sib.code.split('-');
      const n = parseInt(sParts[1] || '0', 10);
      if (!Number.isNaN(n) && n > maxL2) maxL2 = n;
    }
    const nextL2 = String(maxL2 + 1).padStart(3, '0');
    return `${l1Seg}-${nextL2}-0000`;
  }

  let maxL3 = 0;
  for (const sib of siblings) {
    const sParts = sib.code.split('-');
    const n = parseInt(sParts[2] || '0', 10);
    if (!Number.isNaN(n) && n > maxL3) maxL3 = n;
  }
  const nextL3 = String(maxL3 + 1).padStart(4, '0');
  return `${l1Seg}-${l2Seg}-${nextL3}`;
}

export function accountToCustomer(acc: Account): Customer {
  return {
    id: acc.id,
    code: acc.code,
    companyName: acc.name,
    contactPerson: acc.contactPerson || 'Account Contact',
    contactDesignation: acc.contactDesignation,
    logoUrl: acc.logoUrl,
    email: acc.email || 'billing@client.pk',
    mobile: acc.mobile || '+92-300-0000000',
    phone: acc.phone,
    address: acc.address,
    taxId: acc.taxId,
    openingBalance: acc.openingBalance ?? 0,
    totalSpent: acc.totalSpent ?? 0,
    loyaltyTier: acc.loyaltyTier || computeLoyaltyTier(acc.totalSpent ?? 0),
    loyaltyPoints: acc.loyaltyPoints ?? Math.round((acc.totalSpent ?? 0) / 100),
    status: acc.customerStatus || 'Active',
    blacklistReason: acc.blacklistReason,
    blacklistedAt: acc.blacklistedAt,
    blacklistedByName: acc.blacklistedByName,
    balance: acc.balance,
    ownerUid: acc.ownerUid,
    createdAt: acc.createdAt,
    updatedAt: acc.updatedAt,
  };
}

export type ChatChannel = 'whatsapp' | 'facebook' | 'instagram';
export type ConversationStatus = 'Open' | 'Pending' | 'Resolved';
export type ChatMessageSource = 'imported_history' | 'manual_crm' | 'meta_webhook';
export type ChatMessageDirection = 'inbound' | 'outbound';
export type ChatMessageType = 'text' | 'image' | 'document' | 'audio' | 'system';

export interface ChatConversation {
  id: string;
  channel: ChatChannel;
  externalThreadId: string;
  contactName: string;
  contactPhone?: string;
  contactHandle?: string;
  customerId?: string;
  customerName?: string;
  assignedStaffUid?: string;
  assignedStaffName?: string;
  status: ConversationStatus;
  unreadCount: number;
  messageCount: number;
  lastMessageText: string;
  lastMessageAt: string;
  lastInboundAt?: string;
  importSource?: string;
  ownerUid: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  channel: ChatChannel;
  externalMessageId: string;
  direction: ChatMessageDirection;
  senderName: string;
  body: string;
  messageType: ChatMessageType;
  mediaCaption?: string;
  source: ChatMessageSource;
  sentAtIso: string;
  ownerUid: string;
  createdAt?: unknown;
}
