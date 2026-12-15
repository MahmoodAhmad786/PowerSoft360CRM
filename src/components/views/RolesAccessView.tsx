import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Building2,
  Check,
  Eye,
  EyeOff,
  FileText,
  ImagePlus,
  KeyRound,
  Lock,
  Plus,
  Save,
  Search,
  Shield,
  Trash2,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';
import {
  AuditLog,
  AuditLogAction,
  CompanyProfile,
  MODULE_LABELS,
  ModuleKey,
  ModulePermissions,
  PermissionAction,
  Role,
  RolePermissionsMap,
  StaffUser,
} from '../../types/cms';
import {
  changeAppCredentialPassword,
  saveCompanyProfile,
  saveRole,
  saveStaffUser,
} from '../../services/cmsActions';
import {
  formatDisplayUsername,
  mapAuthErrorMessage,
  normalizeAppUsername,
  resolveAppLoginEmail,
} from '../../firebase';
import {
  DEFAULT_BRANDING,
  DEFAULT_COMPANY_LOGO_URL,
  PowersoftLogo,
  companyProfileToBranding,
} from '../PrintTemplates';
import { compressLogoFileToDataUrl } from '../../utils/logoImage';
import { CsvImportModal } from '../CsvImportModal';
import { DEFAULT_ROLES } from '../../services/seedWorkspace';

interface RolesAccessViewProps {
  uid: string;
  actorName: string;
  isAdmin: boolean;
  roles: Role[];
  staffUsers: StaffUser[];
  auditLogs: AuditLog[];
  companyProfile: CompanyProfile | null;
  permissions: ModulePermissions;
  currentUserEmail: string;
  activeUsername?: string;
  initialSubTab?: 'users_rights' | 'company_profile' | 'activity';
}

const ACTIONS: PermissionAction[] = ['view', 'create', 'edit', 'delete', 'approve'];

const AUDIT_ACTION_LABELS: Record<AuditLogAction, string> = {
  LETTER_ISSUED: 'Letter Issued',
  LETTER_UPDATED: 'Letter Edited',
  WORDING_UPDATED: 'Wording Updated',
  WORDING_REVERTED: 'Wording Reverted',
  SIGNER_UPDATED: 'Signer Updated',
};

const emptyPerms = (): RolePermissionsMap => {
  const map = {} as RolePermissionsMap;
  for (const m of MODULE_LABELS) {
    map[m.key] = { view: true, create: false, edit: false, delete: false, approve: false };
  }
  return map;
};

const getRoleModulePerms = (role: Role, mod: ModuleKey): ModulePermissions => {
  const direct = role.permissions?.[mod];
  if (direct) return direct;
  if (mod === 'agreements' && role.permissions?.proposals) {
    return role.permissions.proposals;
  }
  if ((mod === 'cash_book' || mod === 'bank_book' || mod === 'journal_entries') && role.permissions?.accounting) {
    return role.permissions.accounting;
  }
  const template = DEFAULT_ROLES.find((r) => r.id === role.id)?.permissions?.[mod];
  if (template) return template;
  return { view: false, create: false, edit: false, delete: false, approve: false };
};

export const RolesAccessView: React.FC<RolesAccessViewProps> = ({
  uid,
  actorName,
  isAdmin,
  roles,
  staffUsers,
  auditLogs,
  companyProfile,
  permissions,
  currentUserEmail,
  activeUsername,
  initialSubTab = 'users_rights',
}) => {
  const [subTab, setSubTab] = useState<'users_rights' | 'company_profile' | 'activity'>(initialSubTab);
  const [activityFilter, setActivityFilter] = useState<'all' | 'letters' | 'wording' | 'signer'>('all');
  const [activitySearch, setActivitySearch] = useState('');

  const [selectedRoleId, setSelectedRoleId] = useState<string>(roles[0]?.id || '');
  const [roleModalOpen, setRoleModalOpen] = useState(false);
  const [userModalOpen, setUserModalOpen] = useState(false);
  const [passwordModalOpen, setPasswordModalOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const activeRole = roles.find((r) => r.id === selectedRoleId) || roles[0] || null;
  const [newRoleName, setNewRoleName] = useState('');
  const [newRoleDesc, setNewRoleDesc] = useState('');

  const [userForm, setUserForm] = useState({
    id: '',
    credentialId: '',
    originalRoleId: '',
    displayName: '',
    username: '',
    email: '',
    password: '',
    showPassword: false,
    roleId: roles[0]?.id || '',
    department: 'Engineering',
    status: 'active' as StaffUser['status'],
  });
  const [savingUser, setSavingUser] = useState(false);

  const [pwForm, setPwForm] = useState({
    currentPassword: '',
    newPassword: '',
    confirmPassword: '',
  });
  const [savingPw, setSavingPw] = useState(false);

  // Company Information Form State
  const [companyForm, setCompanyForm] = useState({
    companyName: DEFAULT_BRANDING.companyName,
    legalName: DEFAULT_BRANDING.companyName,
    tagline: DEFAULT_BRANDING.tagline,
    registrationNo: '',
    taxId: DEFAULT_BRANDING.taxId || '',
    addressLine1: DEFAULT_BRANDING.addressLine1,
    addressLine2: DEFAULT_BRANDING.addressLine2,
    addressLine3: DEFAULT_BRANDING.addressLine3,
    city: 'Gujranwala',
    country: 'Pakistan',
    phone: DEFAULT_BRANDING.phone,
    email: DEFAULT_BRANDING.email || '',
    letterEmail: DEFAULT_BRANDING.letterEmail || '',
    website: DEFAULT_BRANDING.website || '',
    defaultCurrency: 'PKR',
    defaultSignerName: 'Mahmood Ahmad',
    defaultSignerTitle: 'Director Human Resources & Operations',
    logoDataUrl: '',
  });
  const [savingCompany, setSavingCompany] = useState(false);

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);

  useEffect(() => {
    if (companyProfile) {
      setCompanyForm({
        companyName: companyProfile.companyName || DEFAULT_BRANDING.companyName,
        legalName: companyProfile.legalName || companyProfile.companyName || '',
        tagline: companyProfile.tagline || '',
        registrationNo: companyProfile.registrationNo || '',
        taxId: companyProfile.taxId || '',
        addressLine1: companyProfile.addressLine1 || DEFAULT_BRANDING.addressLine1,
        addressLine2: companyProfile.addressLine2 || '',
        addressLine3: companyProfile.addressLine3 || '',
        city: companyProfile.city || '',
        country: companyProfile.country || 'Pakistan',
        phone: companyProfile.phone || DEFAULT_BRANDING.phone,
        email: companyProfile.email || '',
        letterEmail: companyProfile.letterEmail || '',
        website: companyProfile.website || '',
        defaultCurrency: companyProfile.defaultCurrency || 'PKR',
        defaultSignerName: companyProfile.defaultSignerName || 'Mahmood Ahmad',
        defaultSignerTitle: companyProfile.defaultSignerTitle || 'Director Human Resources & Operations',
        logoDataUrl: companyProfile.logoDataUrl || '',
      });
    }
  }, [companyProfile]);

  const showNotice = (msg: string) => {
    setErrorBanner(null);
    setToast(msg);
    setTimeout(() => setToast(null), 5000);
  };

  const togglePermission = async (role: Role, mod: ModuleKey, action: PermissionAction) => {
    if (!permissions.edit) return;
    const fullMap = {} as RolePermissionsMap;
    for (const m of MODULE_LABELS) {
      fullMap[m.key] = { ...getRoleModulePerms(role, m.key) };
    }
    const base = fullMap[mod];
    const updated: RolePermissionsMap = {
      ...fullMap,
      [mod]: {
        ...base,
        [action]: !base[action],
      },
    };
    await saveRole(uid, {
      id: role.id,
      name: role.name,
      description: role.description || '',
      permissions: updated,
      isSystem: role.isSystem,
    });
    const modLabel = MODULE_LABELS.find((m) => m.key === mod)?.label || mod;
    showNotice(`Updated ${action} permission on ${modLabel} for ${role.name}.`);
  };

  const handleCreateRole = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = await saveRole(uid, {
      name: newRoleName,
      description: newRoleDesc,
      permissions: emptyPerms(),
      isSystem: false,
    });
    setSelectedRoleId(id);
    setNewRoleName('');
    setNewRoleDesc('');
    setRoleModalOpen(false);
    showNotice(`Created custom role ${newRoleName}.`);
  };

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    const role = roles.find((r) => r.id === userForm.roleId) || roles[0];
    if (!role) return;
    setErrorBanner(null);
    setSavingUser(true);

    try {
      const loginId = normalizeAppUsername(userForm.username || userForm.email);
      const targetAuthEmail = userForm.email.trim()
        ? resolveAppLoginEmail(userForm.email)
        : resolveAppLoginEmail(loginId);

      if (userForm.id) {
        if (userForm.password.trim() && userForm.password.trim().length < 6) {
          setErrorBanner('New password must be at least 6 characters (or leave blank to keep current).');
          setSavingUser(false);
          return;
        }
        await saveStaffUser(uid, {
          id: userForm.id,
          credentialId: userForm.credentialId || undefined,
          username: loginId || userForm.username,
          email: targetAuthEmail || userForm.email,
          displayName: userForm.displayName,
          roleId: role.id,
          roleName: role.name,
          department: userForm.department,
          status: userForm.status,
          password: userForm.password.trim() || undefined,
          workspaceOwnerUid: uid,
        });
        setUserModalOpen(false);
        showNotice(
          userForm.password.trim()
            ? `Updated access rights & reset application password for ${userForm.displayName}.`
            : `Updated access rights for ${userForm.displayName}.`
        );
        return;
      }

      if (!loginId || loginId.length < 2) {
        setErrorBanner('Please enter a valid application username (minimum 2 characters).');
        setSavingUser(false);
        return;
      }
      if (!userForm.password || userForm.password.trim().length < 6) {
        setErrorBanner('Please enter an initial password (minimum 6 characters).');
        setSavingUser(false);
        return;
      }

      await saveStaffUser(uid, {
        username: loginId,
        email: targetAuthEmail || resolveAppLoginEmail(loginId),
        displayName: userForm.displayName,
        roleId: role.id,
        roleName: role.name,
        department: userForm.department,
        status: userForm.status,
        password: userForm.password.trim(),
        workspaceOwnerUid: uid,
      });

      setUserModalOpen(false);
      showNotice(
        `Provisioned ${userForm.displayName}. Sign in using Username "@${loginId}" and the configured password.`
      );
    } catch (err) {
      setErrorBanner(mapAuthErrorMessage(err));
    } finally {
      setSavingUser(false);
    }
  };

  const handleImportStaffUsers = async (rows: Record<string, string>[]): Promise<number> => {
    let count = 0;
    for (const row of rows) {
      if (!row.email || !row.displayName) continue;
      const matchedRole =
        roles.find((r) => r.name.toLowerCase() === (row.roleName || '').trim().toLowerCase()) ||
        roles.find((r) => r.id === 'role_staff') ||
        roles[0];
      if (!matchedRole) continue;
      await saveStaffUser(uid, {
        displayName: row.displayName,
        username: formatDisplayUsername(row.username || row.email),
        email: row.email,
        roleId: matchedRole.id,
        roleName: matchedRole.name,
        department: row.department || 'Engineering',
        status: row.status === 'suspended' ? 'suspended' : 'active',
        workspaceOwnerUid: uid,
      });
      count++;
    }
    showNotice(`Imported ${count} staff user access record(s).`);
    return count;
  };

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await compressLogoFileToDataUrl(file);
      setCompanyForm((prev) => ({ ...prev, logoDataUrl: dataUrl }));
      showNotice('Company logo loaded & compressed. Click "Save Company Profile" to apply.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to process image file.');
    } finally {
      e.target.value = '';
    }
  };

  const handleSaveCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!companyForm.companyName.trim() || !companyForm.addressLine1.trim() || !companyForm.phone.trim()) {
      setErrorBanner('Company Name, Address Line 1, and Phone are required.');
      return;
    }
    setSavingCompany(true);
    setErrorBanner(null);
    try {
      await saveCompanyProfile(uid, actorName, companyForm, companyProfile);
      showNotice(
        `Saved Company Profile (${companyForm.companyName}). Synced across Invoices, Proposals, Agreements, HR Letters, and Employee Mobile ID Cards.`
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to save company profile.');
    } finally {
      setSavingCompany(false);
    }
  };

  const handleUpdateMyPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pwForm.newPassword.length < 6) {
      setErrorBanner('New password must be at least 6 characters.');
      return;
    }
    if (pwForm.newPassword !== pwForm.confirmPassword) {
      setErrorBanner('New password and confirmation do not match.');
      return;
    }
    setSavingPw(true);
    setErrorBanner(null);
    try {
      const targetUsername = activeUsername || formatDisplayUsername(currentUserEmail);
      await changeAppCredentialPassword(targetUsername, pwForm.currentPassword, pwForm.newPassword);
      setPwForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
      setPasswordModalOpen(false);
      showNotice('Your application login password has been updated.');
    } catch (err) {
      setErrorBanner(mapAuthErrorMessage(err));
    } finally {
      setSavingPw(false);
    }
  };

  const previewBranding = useMemo(
    () =>
      companyProfileToBranding({
        id: 'preview',
        companyName: companyForm.companyName || DEFAULT_BRANDING.companyName,
        legalName: companyForm.legalName,
        tagline: companyForm.tagline,
        registrationNo: companyForm.registrationNo,
        taxId: companyForm.taxId,
        addressLine1: companyForm.addressLine1,
        addressLine2: companyForm.addressLine2,
        addressLine3: companyForm.addressLine3,
        city: companyForm.city,
        country: companyForm.country,
        phone: companyForm.phone,
        email: companyForm.email,
        letterEmail: companyForm.letterEmail,
        website: companyForm.website,
        defaultCurrency: companyForm.defaultCurrency,
        defaultSignerName: companyForm.defaultSignerName,
        defaultSignerTitle: companyForm.defaultSignerTitle,
        logoDataUrl: companyForm.logoDataUrl,
        updatedByUid: uid,
        updatedByName: actorName,
        ownerUid: uid,
      }),
    [companyForm, uid, actorName]
  );

  const filteredAuditLogs = useMemo(() => {
    const q = activitySearch.trim().toLowerCase();
    return [...auditLogs]
      .sort((a, b) => (b.timestampIso || '').localeCompare(a.timestampIso || ''))
      .filter((entry) => {
        if (
          activityFilter === 'letters' &&
          entry.action !== 'LETTER_ISSUED' &&
          entry.action !== 'LETTER_UPDATED'
        ) {
          return false;
        }
        if (
          activityFilter === 'wording' &&
          entry.action !== 'WORDING_UPDATED' &&
          entry.action !== 'WORDING_REVERTED'
        ) {
          return false;
        }
        if (activityFilter === 'signer' && entry.action !== 'SIGNER_UPDATED') return false;
        if (!q) return true;
        return (
          entry.targetLabel.toLowerCase().includes(q) ||
          entry.summary.toLowerCase().includes(q) ||
          (entry.details || '').toLowerCase().includes(q) ||
          entry.actorName.toLowerCase().includes(q) ||
          entry.actorEmail.toLowerCase().includes(q)
        );
      });
  }, [auditLogs, activityFilter, activitySearch]);

  const formatTimestamp = (iso: string) => {
    if (!iso) return '—';
    return iso.replace('T', ' ').slice(0, 19);
  };

  return (
    <div className="space-y-6">
      {toast && (
        <div className="px-4 py-3 text-sm bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 rounded-lg">
          {toast}
        </div>
      )}

      {errorBanner && (
        <div className="px-4 py-3 text-sm bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 rounded-lg">
          {errorBanner}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="text-xs text-slate-500 dark:text-slate-400">
          <span>Settings</span>
          <span className="mx-1.5">›</span>
          <span>Organization &amp; Access</span>
          <span className="mx-1.5">›</span>
          <span className="font-semibold text-slate-900 dark:text-slate-100">
            {subTab === 'company_profile'
              ? 'Company Information & Logo'
              : subTab === 'activity'
              ? 'Activity'
              : 'Users & Rights'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setPasswordModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <KeyRound className="w-3.5 h-3.5" /> Change My Password
          </button>

          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg">
            <button
              type="button"
              onClick={() => setSubTab('users_rights')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                subTab === 'users_rights'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <Shield className="w-3.5 h-3.5" /> Users &amp; Rights
            </button>
            <button
              type="button"
              onClick={() => setSubTab('company_profile')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                subTab === 'company_profile'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <Building2 className="w-3.5 h-3.5" /> Company Profile &amp; Logo
            </button>
            <button
              type="button"
              onClick={() => setSubTab('activity')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                subTab === 'activity'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <Activity className="w-3.5 h-3.5" /> Activity ({auditLogs.length})
            </button>
          </div>
        </div>
      </div>

      {subTab === 'company_profile' ? (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={handleSaveCompany}
            className="xl:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Company Information &amp; Branding Profile
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Central company details &amp; logo automatically reflected across navigation, Invoices, Proposals, Agreements, HR Letters, and Employee ID Cards.
                </p>
              </div>
              <button
                type="submit"
                disabled={savingCompany || (!permissions.edit && !isAdmin)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 hover:opacity-90 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Save className="w-3.5 h-3.5" />
                {savingCompany ? 'Saving Profile...' : 'Save Company Profile'}
              </button>
            </div>

            {/* Company Logo Uploader */}
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                <div className="w-32 h-16 rounded-lg border border-slate-200 dark:border-slate-700 bg-white flex items-center justify-center overflow-hidden p-1.5 shrink-0">
                  <img
                    src={companyForm.logoDataUrl || DEFAULT_COMPANY_LOGO_URL}
                    alt={companyForm.companyName}
                    className="max-h-full max-w-full object-contain"
                  />
                </div>
                <div>
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Company Logo (PNG / JPG / SVG / WebP)
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    Automatically compressed for instant loading on Invoices, Proposals &amp; Employee ID Cards.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap">
                  <ImagePlus className="w-3.5 h-3.5" />
                  Upload Logo
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleLogoUpload}
                    className="hidden"
                  />
                </label>
                {companyForm.logoDataUrl && (
                  <button
                    type="button"
                    onClick={() => setCompanyForm((f) => ({ ...f, logoDataUrl: '' }))}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-red-200 dark:border-red-900 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Remove
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Company Name *
                </label>
                <input
                  required
                  value={companyForm.companyName}
                  onChange={(e) => setCompanyForm({ ...companyForm, companyName: e.target.value })}
                  placeholder="e.g. POWERSOFT360"
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Legal Registered Name
                </label>
                <input
                  value={companyForm.legalName}
                  onChange={(e) => setCompanyForm({ ...companyForm, legalName: e.target.value })}
                  placeholder="e.g. Powersoft360 (Pvt) Ltd"
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Tagline / Slogan
                </label>
                <input
                  value={companyForm.tagline}
                  onChange={(e) => setCompanyForm({ ...companyForm, tagline: e.target.value })}
                  placeholder="e.g. Innovation to move forward!"
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Registration / SECP No.
                </label>
                <input
                  value={companyForm.registrationNo}
                  onChange={(e) => setCompanyForm({ ...companyForm, registrationNo: e.target.value })}
                  placeholder="e.g. REG-2026-00419"
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  NTN / STRN / Tax ID
                </label>
                <input
                  value={companyForm.taxId}
                  onChange={(e) => setCompanyForm({ ...companyForm, taxId: e.target.value })}
                  placeholder="e.g. NTN 4120987-3"
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono text-xs"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Address Line 1 *
                </label>
                <input
                  required
                  value={companyForm.addressLine1}
                  onChange={(e) => setCompanyForm({ ...companyForm, addressLine1: e.target.value })}
                  placeholder="Street / Plaza / Building"
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Address Line 2
                </label>
                <input
                  value={companyForm.addressLine2}
                  onChange={(e) => setCompanyForm({ ...companyForm, addressLine2: e.target.value })}
                  placeholder="Sector / Area"
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Address Line 3
                </label>
                <input
                  value={companyForm.addressLine3}
                  onChange={(e) => setCompanyForm({ ...companyForm, addressLine3: e.target.value })}
                  placeholder="District / Landmark"
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  City
                </label>
                <input
                  value={companyForm.city}
                  onChange={(e) => setCompanyForm({ ...companyForm, city: e.target.value })}
                  placeholder="Gujranwala"
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Country
                </label>
                <input
                  value={companyForm.country}
                  onChange={(e) => setCompanyForm({ ...companyForm, country: e.target.value })}
                  placeholder="Pakistan"
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Primary Phone *
                </label>
                <input
                  required
                  value={companyForm.phone}
                  onChange={(e) => setCompanyForm({ ...companyForm, phone: e.target.value })}
                  placeholder="055-4556056"
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Official / Billing Email
                </label>
                <input
                  type="email"
                  value={companyForm.email}
                  onChange={(e) => setCompanyForm({ ...companyForm, email: e.target.value })}
                  placeholder="billing@company.com"
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Email for Letters (HR / Correspondence)
                </label>
                <input
                  type="email"
                  value={companyForm.letterEmail}
                  onChange={(e) => setCompanyForm({ ...companyForm, letterEmail: e.target.value })}
                  placeholder="hr@company.com (optional — uses Official Email if blank)"
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Website
                </label>
                <input
                  value={companyForm.website}
                  onChange={(e) => setCompanyForm({ ...companyForm, website: e.target.value })}
                  placeholder="www.company.com"
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Default Currency
                </label>
                <select
                  value={companyForm.defaultCurrency}
                  onChange={(e) => setCompanyForm({ ...companyForm, defaultCurrency: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono"
                >
                  <option value="PKR">PKR</option>
                  <option value="USD">USD</option>
                  <option value="AED">AED</option>
                  <option value="SAR">SAR</option>
                  <option value="GBP">GBP</option>
                  <option value="EUR">EUR</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Default Authorized Signatory Name
                </label>
                <input
                  value={companyForm.defaultSignerName}
                  onChange={(e) => setCompanyForm({ ...companyForm, defaultSignerName: e.target.value })}
                  placeholder="e.g. Mahmood Ahmad"
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Default Signatory Title
                </label>
                <input
                  value={companyForm.defaultSignerTitle}
                  onChange={(e) => setCompanyForm({ ...companyForm, defaultSignerTitle: e.target.value })}
                  placeholder="e.g. Chief Executive Officer"
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                />
              </div>
            </div>
          </form>

          {/* Live Letterhead & Header Preview */}
          <div className="xl:col-span-5 space-y-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
              <div className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
                Live Letterhead &amp; Print Header Preview
              </div>
              <div className="bg-white text-slate-900 border border-slate-200 rounded-lg p-5 space-y-4 shadow-xs">
                <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b-2 border-slate-900">
                  <PowersoftLogo branding={previewBranding} compact />
                  <div className="text-right text-[11px] leading-relaxed text-slate-600 max-w-[200px]">
                    {previewBranding.addressLine1 && <div>{previewBranding.addressLine1}</div>}
                    {previewBranding.addressLine2 && <div>{previewBranding.addressLine2}</div>}
                    {previewBranding.addressLine3 && <div>{previewBranding.addressLine3}</div>}
                    {previewBranding.phone && <div>Tel: {previewBranding.phone}</div>}
                    {(previewBranding.email || previewBranding.website) && (
                      <div className="truncate">
                        {[previewBranding.email, previewBranding.website].filter(Boolean).join(' · ')}
                      </div>
                    )}
                    {previewBranding.letterEmail && previewBranding.letterEmail !== previewBranding.email && (
                      <div className="truncate text-slate-500">Letters: {previewBranding.letterEmail}</div>
                    )}
                    {previewBranding.taxId && <div className="font-mono">Tax ID: {previewBranding.taxId}</div>}
                  </div>
                </div>
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span>Currency: <strong className="font-mono text-slate-900">{companyForm.defaultCurrency}</strong></span>
                  {companyForm.registrationNo && (
                    <span className="font-mono">Reg: {companyForm.registrationNo}</span>
                  )}
                </div>
                {(companyForm.defaultSignerName || companyForm.defaultSignerTitle) && (
                  <div className="pt-2 border-t border-slate-100 text-xs">
                    <div className="text-[11px] text-slate-400">Authorized Signatory</div>
                    <div className="font-semibold text-slate-900">{companyForm.defaultSignerName || '—'}</div>
                    <div className="text-slate-600">{companyForm.defaultSignerTitle || '—'}</div>
                  </div>
                )}
              </div>

              <div className="p-3.5 rounded-lg bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-900 text-xs text-indigo-900 dark:text-indigo-200 space-y-1">
                <div className="font-semibold">Automatic Propagation</div>
                <p className="text-[11px] leading-relaxed opacity-90">
                  Saving this Company Information profile automatically updates the ERP header, Service Invoices, Receipts, Customer Proposals, Formal Agreements, HR Letters, and Employee Mobile ID Cards.
                </p>
              </div>
            </div>
          </div>
        </div>
      ) : subTab === 'activity' ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Audit Log (Activity)
              </h3>
              <div className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                <Lock className="w-3.5 h-3.5" />
                <span>Immutable audit trail of issued &amp; edited HR letters, wording changes, and signer updates.</span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg">
                {[
                  { id: 'all', label: 'All' },
                  { id: 'letters', label: 'HR Letters' },
                  { id: 'wording', label: 'Wording Changes' },
                  { id: 'signer', label: 'Signer Changes' },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setActivityFilter(f.id as typeof activityFilter)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md whitespace-nowrap shrink-0 ${
                      activityFilter === f.id
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={activitySearch}
                  onChange={(e) => setActivitySearch(e.target.value)}
                  placeholder="Search LT#, user, event..."
                  className="pl-8 pr-3 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900 w-56"
                />
              </div>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-900">
                    <th className="py-3 px-5">Timestamp (UTC)</th>
                    <th className="py-3 px-4">Event</th>
                    <th className="py-3 px-4">Target</th>
                    <th className="py-3 px-4">Summary &amp; Details</th>
                    <th className="py-3 px-5">Performed By</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                  {filteredAuditLogs.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-10 px-6 text-center text-sm text-slate-500">
                        No audit activity logged yet. Issued HR letters, wording updates, and signer changes appear here automatically.
                      </td>
                    </tr>
                  ) : (
                    filteredAuditLogs.map((log) => (
                      <tr key={log.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/30">
                        <td className="py-3.5 px-5 font-mono tabular-nums text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap">
                          {formatTimestamp(log.timestampIso)}
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                              log.action === 'LETTER_ISSUED'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : log.action === 'LETTER_UPDATED'
                                ? 'text-sky-700 dark:text-sky-400'
                                : log.action === 'SIGNER_UPDATED'
                                ? 'text-indigo-700 dark:text-indigo-400'
                                : 'text-amber-700 dark:text-amber-400'
                            }`}
                          >
                            <FileText className="w-3.5 h-3.5 shrink-0" />
                            {AUDIT_ACTION_LABELS[log.action] || log.action}
                          </span>
                        </td>
                        <td className="py-3.5 px-4 font-mono text-xs font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                          {log.targetLabel}
                        </td>
                        <td className="py-3.5 px-4 max-w-md">
                          <div className="text-slate-900 dark:text-slate-100 font-medium text-xs sm:text-sm">
                            {log.summary}
                          </div>
                          {log.details && (
                            <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 break-words">
                              {log.details}
                            </div>
                          )}
                        </td>
                        <td className="py-3.5 px-5 whitespace-nowrap">
                          <div className="text-xs font-medium text-slate-900 dark:text-slate-100">
                            {log.actorName}
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono">{log.actorEmail}</div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : (
        <>
          {/* Role Matrix Section */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-200 dark:divide-slate-800 self-start">
              <div className="px-4 py-3 flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-500">Access Roles ({roles.length})</span>
                {permissions.create && (
                  <button
                    type="button"
                    onClick={() => setRoleModalOpen(true)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-slate-900 dark:text-slate-100 hover:underline"
                  >
                    <Plus className="w-3.5 h-3.5" /> New Role
                  </button>
                )}
              </div>
              {roles.map((r) => {
                const selected = activeRole?.id === r.id;
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setSelectedRoleId(r.id)}
                    className={`w-full text-left px-4 py-3.5 transition-colors ${
                      selected ? 'bg-slate-900 text-white dark:bg-slate-800' : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-medium">{r.name}</span>
                      <span className={`text-xs ${selected ? 'text-slate-300' : 'text-slate-400'}`}>
                        {r.isSystem ? 'System' : 'Custom'}
                      </span>
                    </div>
                    {r.description && (
                      <div className={`mt-1 text-xs line-clamp-2 ${selected ? 'text-slate-300' : 'text-slate-500'}`}>
                        {r.description}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
              {activeRole ? (
                <>
                  <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                    <div>
                      <div className="flex items-center gap-2 text-xs text-slate-500">
                        <Shield className="w-3.5 h-3.5" /> Permission Rights Matrix
                      </div>
                      <h3 className="text-base font-semibold mt-0.5">{activeRole.name}</h3>
                    </div>
                    <span className="text-xs text-slate-500">
                      {permissions.edit ? 'Click cells to toggle rights' : 'Read-only view'}
                    </span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 bg-slate-50/70 dark:bg-slate-900">
                          <th className="py-3 px-6">CMS Module</th>
                          {ACTIONS.map((a) => (
                            <th key={a} className="py-3 px-3 text-center capitalize">{a}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                        {MODULE_LABELS.map((mod) => (
                          <tr key={mod.key}>
                            <td className="py-3 px-6 font-medium text-slate-800 dark:text-slate-200">{mod.label}</td>
                            {ACTIONS.map((act) => {
                              const enabled = Boolean(getRoleModulePerms(activeRole, mod.key)[act]);
                              return (
                                <td key={act} className="py-3 px-3 text-center">
                                  <button
                                    type="button"
                                    disabled={!permissions.edit}
                                    onClick={() => togglePermission(activeRole, mod.key, act)}
                                    className={`w-7 h-7 inline-flex items-center justify-center rounded-md border transition-colors ${
                                      enabled
                                        ? 'bg-slate-900 border-slate-900 text-white dark:bg-emerald-600 dark:border-emerald-600'
                                        : 'border-slate-200 dark:border-slate-700 text-slate-300 dark:text-slate-600 hover:border-slate-400'
                                    }`}
                                    aria-label={`${mod.label} ${act}`}
                                  >
                                    {enabled && <Check className="w-3.5 h-3.5" />}
                                  </button>
                                </td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              ) : (
                <div className="p-8 text-center text-sm text-slate-500">Select a role to inspect rights.</div>
              )}
            </div>
          </div>

          {/* Staff Users & Role Assignments */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <UserCheck className="w-4 h-4 text-slate-500" />
                  <h3 className="text-sm font-semibold">Application Users &amp; Access Assignments ({staffUsers.length})</h3>
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  Provision staff credentials (Username &amp; Password) at the application level without requiring Gmail accounts.
                </p>
              </div>
              {permissions.create && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setImportOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    <Upload className="w-3.5 h-3.5" /> Import CSV
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setErrorBanner(null);
                      setUserForm({
                        id: '',
                        credentialId: '',
                        originalRoleId: '',
                        displayName: '',
                        username: '',
                        email: '',
                        password: '',
                        showPassword: false,
                        roleId: roles[0]?.id || '',
                        department: 'Engineering',
                        status: 'active',
                      });
                      setUserModalOpen(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" /> Provision Application User
                  </button>
                </div>
              )}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500">
                    <th className="py-3 px-6">User &amp; Login ID</th>
                    <th className="py-3 px-4">Department</th>
                    <th className="py-3 px-4">Assigned Role</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-6 text-right">Manage</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                  {staffUsers.map((u) => {
                    const loginHandle = u.username || formatDisplayUsername(u.email);
                    return (
                      <tr key={u.id}>
                        <td className="py-3.5 px-6">
                          <div className="font-medium text-slate-900 dark:text-slate-100">
                            {u.displayName} {u.email === currentUserEmail && <span className="text-xs text-slate-400">(You)</span>}
                          </div>
                          <div className="text-xs text-slate-500 font-mono">
                            Login ID: <span className="text-slate-700 dark:text-slate-300">{loginHandle}</span> · {u.email}
                          </div>
                        </td>
                        <td className="py-3.5 px-4 text-slate-600 dark:text-slate-300">{u.department || 'General'}</td>
                        <td className="py-3.5 px-4 font-medium">{u.roleName}</td>
                        <td className="py-3.5 px-4 text-xs">
                          <span className={u.status === 'active' ? 'text-emerald-700 dark:text-emerald-400 font-medium' : 'text-red-600 font-medium'}>
                            {u.status === 'active' ? 'Active' : 'Suspended'}
                          </span>
                        </td>
                        <td className="py-3.5 px-6 text-right">
                          {permissions.edit && (
                            <button
                              type="button"
                              onClick={() => {
                                setErrorBanner(null);
                                setUserForm({
                                  id: u.id,
                                  credentialId: u.credentialId || '',
                                  originalRoleId: u.roleId,
                                  displayName: u.displayName,
                                  username: u.username || formatDisplayUsername(u.email),
                                  email: u.email,
                                  password: '',
                                  showPassword: false,
                                  roleId: u.roleId,
                                  department: u.department || 'Engineering',
                                  status: u.status,
                                });
                                setUserModalOpen(true);
                              }}
                              className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
                            >
                              Edit Access
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* Create Role Modal */}
      {roleModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold">Create Custom RBAC Role</h3>
              <button type="button" onClick={() => setRoleModalOpen(false)}><X className="w-4 h-4" /></button>
            </div>
            <form onSubmit={handleCreateRole} className="space-y-4 text-sm">
              <div>
                <label className="block text-xs text-slate-500 mb-1">Role Name *</label>
                <input required value={newRoleName} onChange={(e) => setNewRoleName(e.target.value)} placeholder="e.g. Billing Auditor" className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
              </div>
              <div>
                <label className="block text-xs text-slate-500 mb-1">Description</label>
                <input value={newRoleDesc} onChange={(e) => setNewRoleDesc(e.target.value)} className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
              </div>
              <div className="flex justify-end gap-3">
                <button type="button" onClick={() => setRoleModalOpen(false)} className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700">Cancel</button>
                <button type="submit" className="px-4 py-2 rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900">Create Role</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Provision / Edit Staff User Modal */}
      {userModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold">
                {userForm.id ? 'Edit Staff Access' : 'Provision Application User'}
              </h3>
              <button type="button" onClick={() => setUserModalOpen(false)}><X className="w-4 h-4" /></button>
            </div>
            <form onSubmit={handleSaveUser} className="space-y-3 text-sm">
              <div>
                <label className="block text-xs text-slate-500 mb-1">Display Name *</label>
                <input
                  required
                  value={userForm.displayName}
                  onChange={(e) => setUserForm({ ...userForm, displayName: e.target.value })}
                  placeholder="e.g. Bilal Ahmed"
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                />
              </div>

              <div>
                <label className="block text-xs text-slate-500 mb-1">
                  Application Username / Login ID *
                </label>
                <input
                  required
                  disabled={Boolean(userForm.id)}
                  value={userForm.username}
                  onChange={(e) =>
                    setUserForm({
                      ...userForm,
                      username: e.target.value.toLowerCase().replace(/[^a-z0-9._@-]/g, ''),
                    })
                  }
                  placeholder="e.g. bilal.finance"
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono disabled:opacity-60"
                />
                {!userForm.id && (userForm.username || userForm.email) && (
                  <p className="mt-1 text-[11px] text-slate-500">
                    Sign-in username: <span className="font-mono">@{normalizeAppUsername(userForm.username || userForm.email)}</span>
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs text-slate-500 mb-1">
                  Contact Email (optional — auto-generated if blank)
                </label>
                <input
                  type="email"
                  disabled={Boolean(userForm.id)}
                  value={userForm.email}
                  onChange={(e) => setUserForm({ ...userForm, email: e.target.value })}
                  placeholder={userForm.username ? `${userForm.username}@powercrm.app` : 'user@company.com'}
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 disabled:opacity-60"
                />
              </div>

              <div>
                <label className="block text-xs text-slate-500 mb-1">
                  {userForm.id
                    ? 'Reset / Set Application Password (optional)'
                    : 'Initial Application Password *'}
                </label>
                <div className="relative">
                  <input
                    required={!userForm.id}
                    minLength={6}
                    type={userForm.showPassword ? 'text' : 'password'}
                    value={userForm.password}
                    onChange={(e) => setUserForm({ ...userForm, password: e.target.value })}
                    placeholder={userForm.id ? 'Leave blank to keep existing password' : 'Minimum 6 characters'}
                    className="w-full pl-3 pr-10 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  />
                  <button
                    type="button"
                    onClick={() => setUserForm((f) => ({ ...f, showPassword: !f.showPassword }))}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                    aria-label={userForm.showPassword ? 'Hide password' : 'Show password'}
                  >
                    {userForm.showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Role *</label>
                  <select
                    value={userForm.roleId}
                    onChange={(e) => setUserForm({ ...userForm, roleId: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  >
                    {roles.map((r) => (
                      <option key={r.id} value={r.id}>{r.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-500 mb-1">Status</label>
                  <select
                    value={userForm.status}
                    onChange={(e) => setUserForm({ ...userForm, status: e.target.value as StaffUser['status'] })}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  >
                    <option value="active">Active</option>
                    <option value="suspended">Suspended</option>
                  </select>
                </div>
              </div>
              {userForm.id &&
                userForm.originalRoleId === 'role_super_admin' &&
                userForm.roleId !== 'role_super_admin' && (
                  <div className="p-2.5 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-[11px] text-amber-800 dark:text-amber-300 leading-relaxed">
                    Removing Super Admin removes Roles &amp; Access rights for this logon. Cloud Owner recovery remains available if you need to restore it.
                  </div>
                )}
              <div>
                <label className="block text-xs text-slate-500 mb-1">Department</label>
                <input
                  value={userForm.department}
                  onChange={(e) => setUserForm({ ...userForm, department: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                />
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setUserModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingUser}
                  className="px-4 py-2 rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 disabled:opacity-50"
                >
                  {savingUser ? 'Creating User...' : 'Save Access'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Change My Password Modal */}
      {passwordModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold">Change My Application Password</h3>
              <button type="button" onClick={() => setPasswordModalOpen(false)}><X className="w-4 h-4" /></button>
            </div>
            <form onSubmit={handleUpdateMyPassword} className="space-y-3 text-sm">
              <div>
                <label className="block text-xs text-slate-500 mb-1">Current Password *</label>
                <input
                  required
                  type="password"
                  value={pwForm.currentPassword}
                  onChange={(e) => setPwForm({ ...pwForm, currentPassword: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-500 mb-1">New Password (min 6 characters) *</label>
                <input
                  required
                  minLength={6}
                  type="password"
                  value={pwForm.newPassword}
                  onChange={(e) => setPwForm({ ...pwForm, newPassword: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-500 mb-1">Confirm New Password *</label>
                <input
                  required
                  minLength={6}
                  type="password"
                  value={pwForm.confirmPassword}
                  onChange={(e) => setPwForm({ ...pwForm, confirmPassword: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                />
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setPasswordModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingPw}
                  className="px-4 py-2 rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 disabled:opacity-50"
                >
                  {savingPw ? 'Updating...' : 'Update Password'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <CsvImportModal
        open={importOpen}
        title="Import Staff Users & RBAC Assignments"
        description="Bulk register staff user role profiles mapped to RBAC roles."
        headers={['displayName', 'username', 'email', 'roleName', 'department', 'status']}
        sampleFilename="powercrm-staff-users-template.csv"
        sampleRows={[
          ['Sana Mir', 'sana.pm', 'sana.pm@powercrm.app', 'Project Manager', 'Delivery PMO', 'active'],
          ['Tariq Jameel', 'tariq.finance', 'tariq.finance@powercrm.app', 'Finance Controller', 'Finance & Compliance', 'active'],
        ]}
        onClose={() => setImportOpen(false)}
        onImport={handleImportStaffUsers}
      />
    </div>
  );
};

