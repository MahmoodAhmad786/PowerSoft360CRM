import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Download,
  Eye,
  FileText,
  ImagePlus,
  Pencil,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import {
  CompanyProfile,
  Employee,
  HR_LETTER_TYPES,
  HrLetter,
  HrLetterConfig,
  HrLetterType,
  ModulePermissions,
  todayIso,
} from '../../types/cms';
import {
  issueHrLetter,
  saveHrLetterSignerConfig,
  saveHrLetterWordingConfig,
  updateHrLetter,
} from '../../services/cmsActions';
import {
  DEFAULT_HR_LETTER_TEMPLATES,
  DEFAULT_HR_SIGNER,
  downloadHrLetterPdf,
  formatPkrAmount,
  getLetterTypeMeta,
  hasPrintableSalary,
  interpolateLetterTemplate,
  normalizePersonName,
  pkrSalaryInWords,
  splitLetterBodyAtAcceptance,
} from '../../utils/hrLetterUtils';
import { compressLogoFileToDataUrl } from '../../utils/logoImage';
import {
  CompanyBranding,
  PowersoftLogo,
  companyProfileToBranding,
  formatDmySlash,
  persistCompanyBrandingGlobally,
  saveCompanyBranding,
  useCompanyBranding,
} from '../PrintTemplates';

interface HrLettersPanelProps {
  mode: 'new_letter' | 'issued_letters' | 'letter_config';
  uid: string;
  actorName: string;
  actorEmail: string;
  isAdmin: boolean;
  permissions: ModulePermissions;
  employees: Employee[];
  hrLetters: HrLetter[];
  hrLetterConfig: HrLetterConfig | null;
  companyProfile?: CompanyProfile | null;
  nextSequenceNumber: number;
  preselectedEmployeeId?: string | null;
  onClearPreselectedEmployee?: () => void;
  onLetterIssued: (letter: HrLetter) => void;
  onNotice: (msg: string) => void;
}

const TEMPLATE_TOKENS = [
  { token: '{{name}}', label: 'Name' },
  { token: '{{emp_code}}', label: 'Emp Code' },
  { token: '{{position}}', label: 'Position' },
  { token: '{{department}}', label: 'Department' },
  { token: '{{joining_date}}', label: 'Joining Date' },
  { token: '{{salary}}', label: 'Monthly Salary' },
  { token: '{{salary_words}}', label: 'Salary in Words' },
  { token: '{{issue_date}}', label: 'Issue Date' },
  { token: '{{company_name}}', label: 'Company Name' },
  { token: '\n----\n', label: '---- (Acceptance Below Signature)' },
];

const LetterSheetPreview: React.FC<{
  branding: CompanyBranding;
  letterNumber: string;
  issueDate: string;
  letterTitle: string;
  letterType: HrLetterType;
  recipientName: string;
  empCode?: string;
  position: string;
  department: string;
  joiningDate: string;
  monthlySalary?: number;
  salaryInWords?: string;
  showSalary?: boolean;
  bodyAboveSignature: string;
  acceptanceBelowSignature?: string;
  signerName: string;
  signerTitle: string;
  signatureDataUrl?: string;
  stampDataUrl?: string;
  showDigitalSignature?: boolean;
  showCompanyStamp?: boolean;
}> = ({
  branding,
  letterNumber,
  issueDate,
  letterTitle,
  letterType,
  recipientName,
  empCode,
  position,
  department,
  joiningDate,
  monthlySalary,
  salaryInWords,
  showSalary,
  bodyAboveSignature,
  acceptanceBelowSignature,
  signerName,
  signerTitle,
  signatureDataUrl,
  stampDataUrl,
  showDigitalSignature,
  showCompanyStamp,
}) => {
  const addressLine = [branding.addressLine1, branding.addressLine2, branding.addressLine3]
    .map((s) => (s || '').trim())
    .filter(Boolean)
    .join(', ');
  const headerEmail = (branding.letterEmail || branding.email || '').trim();
  const printSalary = hasPrintableSalary({ monthlySalary, showSalary });
  const renderSignatureImg = showDigitalSignature !== false && Boolean(signatureDataUrl);
  const renderStampImg = showCompanyStamp !== false && Boolean(stampDataUrl);

  return (
    <div className="bg-white text-slate-900 border border-slate-200 rounded-lg p-7 sm:p-9 space-y-6 shadow-xs">
      {/* Letterhead Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b-2 border-slate-900">
        <div>
          <PowersoftLogo branding={branding} compact />
        </div>
        <div className="text-right text-[11px] leading-relaxed text-slate-600 max-w-xs">
          {addressLine && <div>{addressLine}</div>}
          {branding.phone && <div>Tel: {branding.phone}</div>}
          {(headerEmail || branding.website) && (
            <div>{[headerEmail, branding.website].filter(Boolean).join(' · ')}</div>
          )}
          {branding.taxId && <div className="font-mono">Tax ID: {branding.taxId}</div>}
        </div>
      </div>

      {/* Reference & Date */}
      <div className="flex items-center justify-between text-xs">
        <div className="font-mono font-semibold text-slate-900">Ref: {letterNumber}</div>
        <div className="text-slate-600 tabular-nums">Date: {formatDmySlash(issueDate)}</div>
      </div>

      {/* Title */}
      <div className="text-center">
        <h3 className="inline-block text-base font-bold tracking-wide text-slate-900 border-b border-slate-300 pb-1">
          {letterTitle}
        </h3>
      </div>

      {/* Key Particulars Box */}
      <div className="bg-slate-50 border border-slate-200 rounded-md px-4 py-3 text-xs space-y-1.5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5">
          <div className="flex gap-2">
            <span className="text-slate-500 w-28 shrink-0">
              {letterType === 'offer' ? 'Candidate Name:' : 'Employee Name:'}
            </span>
            <span className="font-semibold text-slate-900">
              {recipientName || '—'}
              {empCode ? ` (${empCode})` : ''}
            </span>
          </div>
          <div className="flex gap-2">
            <span className="text-slate-500 w-28 shrink-0">Position:</span>
            <span className="font-semibold text-slate-900">{position || '—'}</span>
          </div>
          <div className="flex gap-2">
            <span className="text-slate-500 w-28 shrink-0">Department:</span>
            <span className="font-semibold text-slate-900">{department || '—'}</span>
          </div>
          <div className="flex gap-2">
            <span className="text-slate-500 w-28 shrink-0">Joining Date:</span>
            <span className="font-semibold text-slate-900 tabular-nums">
              {joiningDate ? formatDmySlash(joiningDate) : '—'}
            </span>
          </div>
        </div>
        {printSalary && (
          <div className="flex gap-2 pt-1 border-t border-slate-200/80">
            <span className="text-slate-500 w-28 shrink-0">Monthly Salary:</span>
            <span className="font-semibold text-slate-900 tabular-nums">
              {formatPkrAmount(monthlySalary || 0)} ({salaryInWords || pkrSalaryInWords(monthlySalary || 0)})
            </span>
          </div>
        )}
      </div>

      {/* Main Letter Body */}
      <div className="text-[13px] leading-relaxed text-slate-800 whitespace-pre-wrap">
        {bodyAboveSignature || 'Enter letter wording...'}
      </div>

      {/* Company Signature & Stamp */}
      <div className="pt-4 space-y-3">
        <div className="text-xs text-slate-600">For {branding.companyName || 'POWERSOFT360'},</div>
        <div className="flex flex-wrap items-end gap-6 pt-1">
          <div>
            {renderSignatureImg ? (
              <div className="h-14 flex items-end pb-1">
                <img
                  src={signatureDataUrl}
                  alt="Authorized digital signature"
                  className="max-h-14 max-w-[180px] object-contain"
                />
              </div>
            ) : (
              <div className="h-10" />
            )}
            <div className="w-56 border-t border-slate-400 pt-1.5">
              <div className="text-sm font-semibold text-slate-900">{signerName || '—'}</div>
              <div className="text-xs text-slate-600">{signerTitle || '—'}</div>
            </div>
          </div>
          {renderStampImg && (
            <div className="pb-1">
              <img
                src={stampDataUrl}
                alt="Company stamp"
                className="w-[2.5in] max-w-full h-[1.25in] object-contain opacity-90"
              />
            </div>
          )}
        </div>
      </div>

      {/* Acceptance below signature (rendered when wording includes ----) */}
      {acceptanceBelowSignature && acceptanceBelowSignature.trim() && (
        <div className="pt-5 border-t border-dashed border-slate-300 text-xs leading-relaxed text-slate-700 whitespace-pre-wrap">
          {acceptanceBelowSignature}
        </div>
      )}

      {/* Footer */}
      <div className="pt-3 border-t border-slate-200 flex items-center justify-between text-[11px] text-slate-500">
        <span>{branding.companyName || 'POWERSOFT360'} · Official HR Letter</span>
        <span className="font-mono">{letterNumber}</span>
      </div>
    </div>
  );
};

interface EditLetterDraft {
  letterType: HrLetterType;
  employeeId?: string;
  empCode: string;
  recipientName: string;
  recipientEmail: string;
  position: string;
  department: string;
  joiningDate: string;
  issueDate: string;
  monthlySalaryStr: string;
  includeSalary: boolean;
  bodyText: string;
  signerName: string;
  signerTitle: string;
  signatureDataUrl: string;
  stampDataUrl: string;
  showDigitalSignature: boolean;
  showCompanyStamp: boolean;
}

export const HrLettersPanel: React.FC<HrLettersPanelProps> = ({
  mode,
  uid,
  actorName,
  actorEmail,
  isAdmin,
  permissions,
  employees,
  hrLetters,
  hrLetterConfig,
  companyProfile,
  nextSequenceNumber,
  preselectedEmployeeId,
  onClearPreselectedEmployee,
  onLetterIssued,
  onNotice,
}) => {
  const [branding, setBranding] = useCompanyBranding(companyProfile);
  const [showLetterheadEdit, setShowLetterheadEdit] = useState(false);

  const activeTemplates = useMemo<Record<HrLetterType, string>>(
    () => ({
      ...DEFAULT_HR_LETTER_TEMPLATES,
      ...(hrLetterConfig?.templates || {}),
    }),
    [hrLetterConfig]
  );

  const activeSigner = useMemo(
    () => ({
      signerName:
        hrLetterConfig?.signerName?.trim() ||
        companyProfile?.defaultSignerName?.trim() ||
        DEFAULT_HR_SIGNER.signerName,
      signerTitle:
        hrLetterConfig?.signerTitle?.trim() ||
        companyProfile?.defaultSignerTitle?.trim() ||
        DEFAULT_HR_SIGNER.signerTitle,
      signatureDataUrl: hrLetterConfig?.signatureDataUrl || '',
      stampDataUrl: hrLetterConfig?.stampDataUrl || '',
      showDigitalSignature:
        hrLetterConfig?.showDigitalSignature ?? Boolean(hrLetterConfig?.signatureDataUrl),
      showCompanyStamp:
        hrLetterConfig?.showCompanyStamp ?? Boolean(hrLetterConfig?.stampDataUrl),
    }),
    [hrLetterConfig, companyProfile]
  );

  const canEditLetters = isAdmin || permissions.edit;

  // ======================================================
  // 1. NEW LETTER COMPOSER STATE
  // ======================================================
  const [letterType, setLetterType] = useState<HrLetterType>('appointment');
  const [experienceManualMode, setExperienceManualMode] = useState<boolean>(false);
  const [selectedEmpId, setSelectedEmpId] = useState<string>(employees[0]?.id || '');
  const [recipientName, setRecipientName] = useState<string>('');
  const [recipientEmail, setRecipientEmail] = useState<string>('');
  const [empCode, setEmpCode] = useState<string>('');
  const [position, setPosition] = useState<string>('');
  const [department, setDepartment] = useState<string>('');
  const [joiningDate, setJoiningDate] = useState<string>(todayIso());
  const [monthlySalaryStr, setMonthlySalaryStr] = useState<string>('');
  const [includeSalary, setIncludeSalary] = useState<boolean>(true);
  const [issueDate, setIssueDate] = useState<string>(todayIso());
  const [bodyText, setBodyText] = useState<string>('');
  const [bodyManuallyEdited, setBodyManuallyEdited] = useState<boolean>(false);
  const [composerSignerName, setComposerSignerName] = useState<string>(activeSigner.signerName);
  const [composerSignerTitle, setComposerSignerTitle] = useState<string>(activeSigner.signerTitle);
  const [composerSignatureUrl, setComposerSignatureUrl] = useState<string>(
    activeSigner.signatureDataUrl
  );
  const [composerStampUrl, setComposerStampUrl] = useState<string>(activeSigner.stampDataUrl);
  const [composerShowSignature, setComposerShowSignature] = useState<boolean>(
    activeSigner.showDigitalSignature
  );
  const [composerShowStamp, setComposerShowStamp] = useState<boolean>(
    activeSigner.showCompanyStamp
  );
  const [signerOverrideActive, setSignerOverrideActive] = useState<boolean>(false);
  const [issuing, setIssuing] = useState<boolean>(false);

  // Keep per-letter signer & stamp synced from Configuration until user customizes them
  useEffect(() => {
    if (signerOverrideActive) return;
    setComposerSignerName(activeSigner.signerName);
    setComposerSignerTitle(activeSigner.signerTitle);
    setComposerSignatureUrl(activeSigner.signatureDataUrl);
    setComposerStampUrl(activeSigner.stampDataUrl);
    setComposerShowSignature(activeSigner.showDigitalSignature);
    setComposerShowStamp(activeSigner.showCompanyStamp);
  }, [activeSigner, signerOverrideActive]);

  const typeMeta = getLetterTypeMeta(letterType);
  const isCandidateMode = typeMeta.usesCandidateInput;
  const isManualExperienceMode = letterType === 'experience' && experienceManualMode;
  const isManualRecipientInput = isCandidateMode || isManualExperienceMode;

  const parsedSalaryInput = monthlySalaryStr.trim() === '' ? 0 : Math.max(0, Number(monthlySalaryStr) || 0);
  const effectiveShowSalary = includeSalary && parsedSalaryInput > 0;
  const salaryInWords = useMemo(
    () => (effectiveShowSalary ? pkrSalaryInWords(parsedSalaryInput) : ''),
    [effectiveShowSalary, parsedSalaryInput]
  );

  const applyEmployeeFields = (emp: Employee | undefined) => {
    if (!emp) return;
    setSelectedEmpId(emp.id);
    setRecipientName(emp.fullName);
    setRecipientEmail(emp.email || '');
    setEmpCode(emp.empCode || '');
    setPosition(emp.designation || '');
    setDepartment(emp.department || '');
    setJoiningDate(emp.joinDate || todayIso());
    const sal = emp.baseSalary && emp.baseSalary > 0 ? String(emp.baseSalary) : '';
    setMonthlySalaryStr(sal);
    setIncludeSalary(Boolean(sal));
  };

  useEffect(() => {
    if (preselectedEmployeeId) {
      const emp = employees.find((e) => e.id === preselectedEmployeeId);
      if (emp) {
        if (letterType === 'offer') {
          setLetterType('appointment');
        }
        setExperienceManualMode(false);
        applyEmployeeFields(emp);
        setBodyManuallyEdited(false);
      }
      onClearPreselectedEmployee?.();
    }
  }, [preselectedEmployeeId, employees]);

  // When switching between offer (candidate) vs employee-linked letter types
  useEffect(() => {
    if (isCandidateMode) {
      if (empCode) {
        setRecipientName('');
        setRecipientEmail('');
        setEmpCode('');
        setPosition('');
        setDepartment('Engineering');
        setJoiningDate(todayIso());
        setMonthlySalaryStr('');
        setIncludeSalary(true);
        setBodyManuallyEdited(false);
      }
    } else if (!isManualExperienceMode) {
      const targetEmp = employees.find((e) => e.id === selectedEmpId) || employees[0];
      if (targetEmp && (!recipientName || !empCode)) {
        applyEmployeeFields(targetEmp);
      }
    }
  }, [letterType, experienceManualMode, employees.length]);

  // Keep body text synced with standard template until user edits wording directly
  useEffect(() => {
    if (bodyManuallyEdited) return;
    const rawTpl = activeTemplates[letterType] || DEFAULT_HR_LETTER_TEMPLATES[letterType];
    const resolvedEmpCode = isCandidateMode
      ? 'Candidate'
      : isManualExperienceMode
      ? empCode.trim() || 'N/A'
      : empCode;
    const rendered = interpolateLetterTemplate(rawTpl, {
      name: recipientName,
      empCode: resolvedEmpCode,
      position,
      department,
      joiningDate,
      monthlySalary: effectiveShowSalary ? parsedSalaryInput : undefined,
      issueDate,
      companyName: branding.companyName || 'POWERSOFT360',
      signerName: composerSignerName || activeSigner.signerName,
      signerTitle: composerSignerTitle || activeSigner.signerTitle,
    });
    setBodyText(rendered);
  }, [
    bodyManuallyEdited,
    activeTemplates,
    letterType,
    recipientName,
    empCode,
    position,
    department,
    joiningDate,
    effectiveShowSalary,
    parsedSalaryInput,
    issueDate,
    branding.companyName,
    composerSignerName,
    composerSignerTitle,
    activeSigner.signerName,
    activeSigner.signerTitle,
    isCandidateMode,
    isManualExperienceMode,
  ]);

  const liveInterpolatedBody = useMemo(
    () =>
      interpolateLetterTemplate(bodyText, {
        name: recipientName,
        empCode: isCandidateMode
          ? 'Candidate'
          : isManualExperienceMode
          ? empCode.trim() || 'N/A'
          : empCode,
        position,
        department,
        joiningDate,
        monthlySalary: effectiveShowSalary ? parsedSalaryInput : undefined,
        issueDate,
        companyName: branding.companyName || 'POWERSOFT360',
        signerName: composerSignerName || activeSigner.signerName,
        signerTitle: composerSignerTitle || activeSigner.signerTitle,
      }),
    [
      bodyText,
      recipientName,
      empCode,
      position,
      department,
      joiningDate,
      effectiveShowSalary,
      parsedSalaryInput,
      issueDate,
      branding.companyName,
      composerSignerName,
      composerSignerTitle,
      activeSigner.signerName,
      activeSigner.signerTitle,
      isCandidateMode,
      isManualExperienceMode,
    ]
  );

  const { bodyAboveSignature, acceptanceBelowSignature } = useMemo(
    () => splitLetterBodyAtAcceptance(liveInterpolatedBody),
    [liveInterpolatedBody]
  );

  const previewLtNumber = `LT-${String(nextSequenceNumber).padStart(4, '0')}`;

  const matchingPriorLetters = useMemo(() => {
    const cleanName = normalizePersonName(recipientName);
    if (!cleanName && (isManualRecipientInput || !selectedEmpId)) return [];
    return hrLetters
      .filter((l) => {
        if (l.letterType !== letterType) return false;
        if (!isManualRecipientInput && selectedEmpId && l.employeeId === selectedEmpId) {
          return true;
        }
        return Boolean(cleanName) && normalizePersonName(l.recipientName) === cleanName;
      })
      .sort((a, b) => b.letterNumber.localeCompare(a.letterNumber));
  }, [hrLetters, letterType, recipientName, selectedEmpId, isManualRecipientInput]);

  const handleUploadAsset = async (
    file: File | undefined,
    onLoaded: (dataUrl: string) => void,
    label: string
  ) => {
    if (!file) return;
    try {
      const dataUrl = await compressLogoFileToDataUrl(file);
      onLoaded(dataUrl);
      onNotice(`${label} loaded and ready.`);
    } catch (err) {
      onNotice(err instanceof Error ? err.message : `Unable to process ${label.toLowerCase()}.`);
    }
  };

  const handleIssueLetter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!permissions.create) return;
    if (
      !recipientName.trim() ||
      !position.trim() ||
      !department.trim() ||
      !liveInterpolatedBody.trim() ||
      !composerSignerName.trim() ||
      !composerSignerTitle.trim()
    ) {
      onNotice('Fill in recipient, position, department, signer name/designation, and letter text.');
      return;
    }

    setIssuing(true);
    try {
      const maxExistingSeq = hrLetters.reduce((max, item) => {
        const parsed = parseInt((item.letterNumber || '').replace(/^LT-/, ''), 10);
        return !Number.isNaN(parsed) && parsed > max ? parsed : max;
      }, 0);

      const issued = await issueHrLetter(uid, {
        letterType,
        ...(isManualRecipientInput
          ? { ...(empCode.trim() ? { empCode: empCode.trim() } : {}) }
          : { employeeId: selectedEmpId, empCode }),
        recipientName: recipientName.trim(),
        ...(recipientEmail.trim() ? { recipientEmail: recipientEmail.trim() } : {}),
        position: position.trim(),
        department: department.trim(),
        joiningDate: joiningDate || todayIso(),
        ...(effectiveShowSalary ? { monthlySalary: parsedSalaryInput } : {}),
        showSalary: effectiveShowSalary,
        issueDate: issueDate || todayIso(),
        bodyText: liveInterpolatedBody,
        signerName: composerSignerName.trim(),
        signerTitle: composerSignerTitle.trim(),
        ...(composerSignatureUrl ? { signatureDataUrl: composerSignatureUrl } : {}),
        ...(composerStampUrl ? { stampDataUrl: composerStampUrl } : {}),
        showDigitalSignature: composerShowSignature && Boolean(composerSignatureUrl),
        showCompanyStamp: composerShowStamp && Boolean(composerStampUrl),
        actorName,
        actorEmail,
        maxExistingSequence: maxExistingSeq,
      });

      await downloadHrLetterPdf(issued, branding);
      onLetterIssued(issued);
      onNotice(`Issued ${issued.letterNumber} (${typeMeta.label}) to ${issued.recipientName} and downloaded PDF.`);
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Failed to issue HR letter.');
    } finally {
      setIssuing(false);
    }
  };

  // ======================================================
  // 2. ISSUED LETTERS & EDIT MODAL STATE
  // ======================================================
  const [issuedSearch, setIssuedSearch] = useState('');
  const [issuedTypeFilter, setIssuedTypeFilter] = useState<'all' | HrLetterType>('all');
  const [previewModalLetter, setPreviewModalLetter] = useState<HrLetter | null>(null);
  const [editingLetter, setEditingLetter] = useState<HrLetter | null>(null);
  const [editDraft, setEditDraft] = useState<EditLetterDraft | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);

  const openEditLetterModal = (letter: HrLetter) => {
    const salExists = hasPrintableSalary(letter);
    setEditDraft({
      letterType: letter.letterType,
      employeeId: letter.employeeId,
      empCode: letter.empCode || '',
      recipientName: letter.recipientName,
      recipientEmail: letter.recipientEmail || '',
      position: letter.position,
      department: letter.department,
      joiningDate: letter.joiningDate || todayIso(),
      issueDate: letter.issueDate || todayIso(),
      monthlySalaryStr:
        typeof letter.monthlySalary === 'number' && letter.monthlySalary > 0
          ? String(letter.monthlySalary)
          : '',
      includeSalary: salExists,
      bodyText: letter.bodyText || letter.bodyAboveSignature || '',
      signerName: letter.signerName || activeSigner.signerName,
      signerTitle: letter.signerTitle || activeSigner.signerTitle,
      signatureDataUrl: letter.signatureDataUrl || '',
      stampDataUrl: letter.stampDataUrl || '',
      showDigitalSignature: letter.showDigitalSignature ?? Boolean(letter.signatureDataUrl),
      showCompanyStamp: letter.showCompanyStamp ?? Boolean(letter.stampDataUrl),
    });
    setEditingLetter(letter);
    setPreviewModalLetter(null);
  };

  const editDerived = useMemo(() => {
    if (!editDraft) return null;
    const rawSalary =
      editDraft.monthlySalaryStr.trim() === ''
        ? 0
        : Math.max(0, Number(editDraft.monthlySalaryStr) || 0);
    const showSal = editDraft.includeSalary && rawSalary > 0;
    const interpolated = interpolateLetterTemplate(editDraft.bodyText, {
      name: editDraft.recipientName,
      empCode: editDraft.empCode.trim() || (editDraft.letterType === 'offer' ? 'Candidate' : 'N/A'),
      position: editDraft.position,
      department: editDraft.department,
      joiningDate: editDraft.joiningDate,
      monthlySalary: showSal ? rawSalary : undefined,
      issueDate: editDraft.issueDate,
      companyName: branding.companyName || 'POWERSOFT360',
      signerName: editDraft.signerName,
      signerTitle: editDraft.signerTitle,
    });
    const split = splitLetterBodyAtAcceptance(interpolated);
    return {
      salaryNum: rawSalary,
      showSalary: showSal,
      salaryInWords: showSal ? pkrSalaryInWords(rawSalary) : '',
      interpolatedBody: interpolated,
      bodyAboveSignature: split.bodyAboveSignature,
      acceptanceBelowSignature: split.acceptanceBelowSignature,
      typeMeta: getLetterTypeMeta(editDraft.letterType),
    };
  }, [editDraft, branding.companyName]);

  const handleSaveEditedLetter = async (downloadPdfAfterSave: boolean) => {
    if (!editingLetter || !editDraft || !editDerived || !canEditLetters) return;
    if (
      !editDraft.recipientName.trim() ||
      !editDraft.position.trim() ||
      !editDraft.department.trim() ||
      !editDraft.signerName.trim() ||
      !editDraft.signerTitle.trim() ||
      !editDerived.interpolatedBody.trim()
    ) {
      onNotice('Fill in recipient, position, department, signer name/designation, and letter text.');
      return;
    }

    setSavingEdit(true);
    try {
      const updated = await updateHrLetter(uid, {
        existing: editingLetter,
        letterType: editDraft.letterType,
        employeeId: editDraft.employeeId,
        empCode: editDraft.empCode,
        recipientName: editDraft.recipientName,
        recipientEmail: editDraft.recipientEmail,
        position: editDraft.position,
        department: editDraft.department,
        joiningDate: editDraft.joiningDate || todayIso(),
        monthlySalary: editDerived.showSalary ? editDerived.salaryNum : undefined,
        showSalary: editDerived.showSalary,
        issueDate: editDraft.issueDate || todayIso(),
        bodyText: editDerived.interpolatedBody,
        signerName: editDraft.signerName,
        signerTitle: editDraft.signerTitle,
        signatureDataUrl: editDraft.signatureDataUrl,
        stampDataUrl: editDraft.stampDataUrl,
        showDigitalSignature:
          editDraft.showDigitalSignature && Boolean(editDraft.signatureDataUrl),
        showCompanyStamp: editDraft.showCompanyStamp && Boolean(editDraft.stampDataUrl),
        actorName,
        actorEmail,
      });

      if (downloadPdfAfterSave) {
        await downloadHrLetterPdf(updated, branding);
      }

      setEditingLetter(null);
      setEditDraft(null);
      onNotice(
        downloadPdfAfterSave
          ? `Updated ${updated.letterNumber} and downloaded PDF.`
          : `Saved changes to ${updated.letterNumber} (${updated.recipientName}).`
      );
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Failed to update issued letter.');
    } finally {
      setSavingEdit(false);
    }
  };

  const sortedIssuedLetters = useMemo(() => {
    const q = issuedSearch.trim().toLowerCase();
    return [...hrLetters]
      .sort((a, b) => b.letterNumber.localeCompare(a.letterNumber))
      .filter((l) => {
        if (issuedTypeFilter !== 'all' && l.letterType !== issuedTypeFilter) return false;
        if (!q) return true;
        return (
          l.letterNumber.toLowerCase().includes(q) ||
          l.recipientName.toLowerCase().includes(q) ||
          l.position.toLowerCase().includes(q) ||
          l.department.toLowerCase().includes(q) ||
          (l.empCode || '').toLowerCase().includes(q)
        );
      });
  }, [hrLetters, issuedSearch, issuedTypeFilter]);

  // ======================================================
  // 3. CONFIGURATION STATE (Letter wording, signer, signature & stamp)
  // ======================================================
  const [configType, setConfigType] = useState<HrLetterType>('offer');
  const [wordingDrafts, setWordingDrafts] = useState<Record<HrLetterType, string>>(activeTemplates);
  const [signerNameInput, setSignerNameInput] = useState<string>(activeSigner.signerName);
  const [signerTitleInput, setSignerTitleInput] = useState<string>(activeSigner.signerTitle);
  const [configSignatureUrl, setConfigSignatureUrl] = useState<string>(
    activeSigner.signatureDataUrl
  );
  const [configStampUrl, setConfigStampUrl] = useState<string>(activeSigner.stampDataUrl);
  const [configShowSignature, setConfigShowSignature] = useState<boolean>(
    activeSigner.showDigitalSignature
  );
  const [configShowStamp, setConfigShowStamp] = useState<boolean>(activeSigner.showCompanyStamp);
  const [savingWording, setSavingWording] = useState(false);
  const [savingSigner, setSavingSigner] = useState(false);
  const configTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    setWordingDrafts(activeTemplates);
  }, [activeTemplates]);

  useEffect(() => {
    setSignerNameInput(activeSigner.signerName);
    setSignerTitleInput(activeSigner.signerTitle);
    setConfigSignatureUrl(activeSigner.signatureDataUrl);
    setConfigStampUrl(activeSigner.stampDataUrl);
    setConfigShowSignature(activeSigner.showDigitalSignature);
    setConfigShowStamp(activeSigner.showCompanyStamp);
  }, [activeSigner]);

  const activeConfigText = wordingDrafts[configType] ?? DEFAULT_HR_LETTER_TEMPLATES[configType];
  const savedConfigText = activeTemplates[configType] ?? DEFAULT_HR_LETTER_TEMPLATES[configType];
  const factoryDefaultText = DEFAULT_HR_LETTER_TEMPLATES[configType];
  const isWordingDirty = activeConfigText !== savedConfigText;
  const isCustomComparedToDefault =
    savedConfigText !== factoryDefaultText || activeConfigText !== factoryDefaultText;

  const isSignerDirty =
    signerNameInput.trim() !== activeSigner.signerName ||
    signerTitleInput.trim() !== activeSigner.signerTitle ||
    configSignatureUrl !== activeSigner.signatureDataUrl ||
    configStampUrl !== activeSigner.stampDataUrl ||
    configShowSignature !== activeSigner.showDigitalSignature ||
    configShowStamp !== activeSigner.showCompanyStamp;

  const insertTokenIntoWording = (token: string) => {
    const el = configTextareaRef.current;
    if (!el) {
      setWordingDrafts((prev) => ({
        ...prev,
        [configType]: `${prev[configType] || ''}${token}`,
      }));
      return;
    }
    const start = el.selectionStart ?? activeConfigText.length;
    const end = el.selectionEnd ?? activeConfigText.length;
    const next = activeConfigText.slice(0, start) + token + activeConfigText.slice(end);
    setWordingDrafts((prev) => ({ ...prev, [configType]: next }));
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + token.length, start + token.length);
    });
  };

  const handleSaveWording = async () => {
    if (!isAdmin) return;
    setSavingWording(true);
    try {
      await saveHrLetterWordingConfig(uid, {
        letterType: configType,
        templates: wordingDrafts,
        signerName: activeSigner.signerName,
        signerTitle: activeSigner.signerTitle,
        signatureDataUrl: activeSigner.signatureDataUrl,
        stampDataUrl: activeSigner.stampDataUrl,
        showDigitalSignature: activeSigner.showDigitalSignature,
        showCompanyStamp: activeSigner.showCompanyStamp,
        action: 'WORDING_UPDATED',
        previousWording: savedConfigText,
        actorName,
        actorEmail,
      });
      onNotice(
        `Saved standard wording for ${getLetterTypeMeta(configType).label} and recorded in Audit log.`
      );
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Unable to save letter wording.');
    } finally {
      setSavingWording(false);
    }
  };

  const handleRevertToDefaultWording = async () => {
    if (!isAdmin) return;
    const nextTemplates = {
      ...wordingDrafts,
      [configType]: DEFAULT_HR_LETTER_TEMPLATES[configType],
    };
    setWordingDrafts(nextTemplates);
    setSavingWording(true);
    try {
      await saveHrLetterWordingConfig(uid, {
        letterType: configType,
        templates: nextTemplates,
        signerName: activeSigner.signerName,
        signerTitle: activeSigner.signerTitle,
        signatureDataUrl: activeSigner.signatureDataUrl,
        stampDataUrl: activeSigner.stampDataUrl,
        showDigitalSignature: activeSigner.showDigitalSignature,
        showCompanyStamp: activeSigner.showCompanyStamp,
        action: 'WORDING_REVERTED',
        previousWording: savedConfigText,
        actorName,
        actorEmail,
      });
      onNotice(`Reverted ${getLetterTypeMeta(configType).label} back to default standard wording.`);
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Unable to revert letter wording.');
    } finally {
      setSavingWording(false);
    }
  };

  const handleSaveSigner = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || !signerNameInput.trim() || !signerTitleInput.trim()) return;
    setSavingSigner(true);
    try {
      await saveHrLetterSignerConfig(uid, {
        signerName: signerNameInput.trim(),
        signerTitle: signerTitleInput.trim(),
        signatureDataUrl: configSignatureUrl,
        stampDataUrl: configStampUrl,
        showDigitalSignature: configShowSignature && Boolean(configSignatureUrl),
        showCompanyStamp: configShowStamp && Boolean(configStampUrl),
        previousSignerName: activeSigner.signerName,
        previousSignerTitle: activeSigner.signerTitle,
        templates: activeTemplates,
        actorName,
        actorEmail,
      });
      onNotice(
        `Updated signer, digital signature & stamp defaults for ${signerNameInput.trim()} (${signerTitleInput.trim()}).`
      );
    } catch (err) {
      onNotice(err instanceof Error ? err.message : 'Unable to save signer settings.');
    } finally {
      setSavingSigner(false);
    }
  };

  // ======================================================
  // RENDER: NEW LETTER (HR › Operations › New letter)
  // ======================================================
  if (mode === 'new_letter') {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            <span>HR</span>
            <span className="mx-1.5">›</span>
            <span>Operations</span>
            <span className="mx-1.5">›</span>
            <span className="font-semibold text-slate-900 dark:text-slate-100">New letter</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowLetterheadEdit((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <Building2 className="w-3.5 h-3.5" />
              {showLetterheadEdit ? 'Hide Letterhead Setup' : 'Letterhead Setup'}
            </button>
          </div>
        </div>

        {showLetterheadEdit && (
          <div className="p-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div>
              <label className="block text-slate-500 mb-1">Company Name</label>
              <input
                value={branding.companyName}
                onChange={(e) => {
                  const next = { ...branding, companyName: e.target.value };
                  setBranding(next);
                  saveCompanyBranding(next);
                }}
                className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-slate-500 mb-1">Tagline</label>
              <input
                value={branding.tagline}
                onChange={(e) => {
                  const next = { ...branding, tagline: e.target.value };
                  setBranding(next);
                  saveCompanyBranding(next);
                }}
                className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-slate-500 mb-1">Telephone</label>
              <input
                value={branding.phone}
                onChange={(e) => {
                  const next = { ...branding, phone: e.target.value };
                  setBranding(next);
                  saveCompanyBranding(next);
                }}
                className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-slate-500 mb-1">
                Email for Letters <span className="text-[10px] text-slate-400">(Shown on letter header)</span>
              </label>
              <input
                type="email"
                placeholder="hr@company.com"
                value={branding.letterEmail || ''}
                onChange={(e) => {
                  const next = { ...branding, letterEmail: e.target.value };
                  setBranding(next);
                  saveCompanyBranding(next);
                }}
                className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-slate-500 mb-1">Official / Fallback Email</label>
              <input
                type="email"
                placeholder="info@company.com"
                value={branding.email || ''}
                onChange={(e) => {
                  const next = { ...branding, email: e.target.value };
                  setBranding(next);
                  saveCompanyBranding(next);
                }}
                className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-slate-500 mb-1">Website</label>
              <input
                placeholder="www.company.com"
                value={branding.website || ''}
                onChange={(e) => {
                  const next = { ...branding, website: e.target.value };
                  setBranding(next);
                  saveCompanyBranding(next);
                }}
                className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-slate-500 mb-1">Address Line 1</label>
              <input
                value={branding.addressLine1}
                onChange={(e) => {
                  const next = { ...branding, addressLine1: e.target.value };
                  setBranding(next);
                  saveCompanyBranding(next);
                }}
                className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-slate-500 mb-1">City / Address Line 3</label>
              <input
                value={branding.addressLine3}
                onChange={(e) => {
                  const next = { ...branding, addressLine3: e.target.value };
                  setBranding(next);
                  saveCompanyBranding(next);
                }}
                className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
              />
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <button
                type="button"
                onClick={async () => {
                  const ok = await persistCompanyBrandingGlobally(branding);
                  onNotice(ok ? 'Saved company logo & letterhead across all reports.' : 'Saved letterhead locally.');
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 font-medium whitespace-nowrap"
              >
                <Save className="w-3.5 h-3.5" />
                Save Globally
              </button>
              {companyProfile && (
                <button
                  type="button"
                  onClick={() => {
                    const synced = companyProfileToBranding(companyProfile);
                    setBranding(synced);
                    saveCompanyBranding(synced);
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  <RotateCcw className="w-3 h-3" />
                  Sync Saved Profile
                </button>
              )}
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Composer Form */}
          <form
            onSubmit={handleIssueLetter}
            className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4 text-sm"
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <h3 className="font-semibold text-slate-900 dark:text-slate-100">Compose HR Letter</h3>
                <div className="text-xs text-slate-500 font-mono">Next Reference: {previewLtNumber}</div>
              </div>
              {bodyManuallyEdited && (
                <button
                  type="button"
                  onClick={() => setBodyManuallyEdited(false)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:underline whitespace-nowrap"
                >
                  <RotateCcw className="w-3 h-3" /> Reset text
                </button>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Letter Kind *
              </label>
              <select
                value={letterType}
                onChange={(e) => {
                  setLetterType(e.target.value as HrLetterType);
                  setBodyManuallyEdited(false);
                }}
                className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 text-sm"
              >
                {HR_LETTER_TYPES.map((t) => (
                  <option key={t.key} value={t.key}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>

            {letterType === 'experience' && (
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Employee Source
                </label>
                <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setExperienceManualMode(false);
                      const targetEmp = employees.find((x) => x.id === selectedEmpId) || employees[0];
                      applyEmployeeFields(targetEmp);
                      setBodyManuallyEdited(false);
                    }}
                    className={`px-3 py-1.5 rounded-md font-medium transition-colors whitespace-nowrap ${
                      !experienceManualMode
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Select Employee Record
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setExperienceManualMode(true);
                      setRecipientName('');
                      setRecipientEmail('');
                      setEmpCode('');
                      setPosition('');
                      setDepartment('Engineering');
                      setJoiningDate(todayIso());
                      setMonthlySalaryStr('');
                      setIncludeSalary(true);
                      setBodyManuallyEdited(false);
                    }}
                    className={`px-3 py-1.5 rounded-md font-medium transition-colors whitespace-nowrap ${
                      experienceManualMode
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Enter Manual Employee
                  </button>
                </div>
              </div>
            )}

            {isCandidateMode ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Candidate Name *
                  </label>
                  <input
                    required
                    placeholder="Type candidate full name..."
                    value={recipientName}
                    onChange={(e) => setRecipientName(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Candidate Email
                  </label>
                  <input
                    type="email"
                    placeholder="candidate@email.com"
                    value={recipientEmail}
                    onChange={(e) => setRecipientEmail(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  />
                </div>
              </div>
            ) : isManualExperienceMode ? (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Manual Employee Name *
                  </label>
                  <input
                    required
                    placeholder="Type former employee full name..."
                    value={recipientName}
                    onChange={(e) => setRecipientName(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Employee Code
                  </label>
                  <input
                    placeholder="e.g. EMP-095"
                    value={empCode}
                    onChange={(e) => setEmpCode(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono"
                  />
                </div>
                <div className="sm:col-span-3">
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                    Employee Email (Optional)
                  </label>
                  <input
                    type="email"
                    placeholder="employee@email.com"
                    value={recipientEmail}
                    onChange={(e) => setRecipientEmail(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  />
                </div>
              </div>
            ) : (
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Employee Record *
                </label>
                <select
                  required
                  value={selectedEmpId}
                  onChange={(e) => {
                    const emp = employees.find((x) => x.id === e.target.value);
                    applyEmployeeFields(emp);
                    setBodyManuallyEdited(false);
                  }}
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                >
                  {employees.length === 0 && <option value="">No employees found</option>}
                  {employees.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.empCode} · {e.fullName} — {e.designation}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Position *
                </label>
                <input
                  required
                  value={position}
                  onChange={(e) => setPosition(e.target.value)}
                  placeholder="e.g. Senior Engineer"
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Department *
                </label>
                <input
                  required
                  value={department}
                  onChange={(e) => setDepartment(e.target.value)}
                  placeholder="e.g. Engineering"
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Joining Date *
                </label>
                <input
                  type="date"
                  required
                  value={joiningDate}
                  onChange={(e) => setJoiningDate(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Issue Date *
                </label>
                <input
                  type="date"
                  required
                  value={issueDate}
                  onChange={(e) => setIssueDate(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono"
                />
              </div>
            </div>

            {/* Optional Monthly Salary */}
            <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Monthly Salary (PKR) <span className="text-slate-400 font-normal">(Optional)</span>
                </label>
                <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeSalary}
                    onChange={(e) => setIncludeSalary(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  Print salary on letter
                </label>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min="0"
                  step="1"
                  placeholder="Leave blank to omit salary from print"
                  value={monthlySalaryStr}
                  onChange={(e) => {
                    const val = e.target.value;
                    setMonthlySalaryStr(val);
                    if (Number(val) > 0) setIncludeSalary(true);
                  }}
                  className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono tabular-nums"
                />
                {monthlySalaryStr && (
                  <button
                    type="button"
                    onClick={() => {
                      setMonthlySalaryStr('');
                      setIncludeSalary(false);
                    }}
                    className="px-2.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    Clear
                  </button>
                )}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400">
                {effectiveShowSalary ? (
                  <>
                    In words:{' '}
                    <span className="font-medium text-slate-800 dark:text-slate-200">{salaryInWords}</span>
                  </>
                ) : (
                  <span className="italic">Salary will not be printed on the letter or PDF.</span>
                )}
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Letter Text (Editable) *
                </label>
                <span className="text-[11px] text-slate-400">Text after ---- prints below signature</span>
              </div>
              <textarea
                required
                rows={10}
                value={bodyText}
                onChange={(e) => {
                  setBodyText(e.target.value);
                  setBodyManuallyEdited(true);
                }}
                className="w-full px-3 py-2.5 text-xs leading-relaxed border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-sans"
              />
            </div>

            {/* Editable Signer, Digital Signature & Stamp */}
            <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Authorized Signatory, Digital Signature &amp; Stamp
                </span>
                {signerOverrideActive && (
                  <button
                    type="button"
                    onClick={() => setSignerOverrideActive(false)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:underline"
                  >
                    <RotateCcw className="w-3 h-3" /> Reset to default
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">
                    Signer Name *
                  </label>
                  <input
                    required
                    value={composerSignerName}
                    onChange={(e) => {
                      setComposerSignerName(e.target.value);
                      setSignerOverrideActive(true);
                    }}
                    placeholder="e.g. Mahmood Ahmad"
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">
                    Signer Designation *
                  </label>
                  <input
                    required
                    value={composerSignerTitle}
                    onChange={(e) => {
                      setComposerSignerTitle(e.target.value);
                      setSignerOverrideActive(true);
                    }}
                    placeholder="e.g. Chief Executive Officer"
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2">
                  <label className="flex items-center justify-between gap-2 cursor-pointer">
                    <span className="font-medium text-slate-700 dark:text-slate-300">Digital Signature</span>
                    <input
                      type="checkbox"
                      checked={composerShowSignature}
                      onChange={(e) => {
                        setComposerShowSignature(e.target.checked);
                        setSignerOverrideActive(true);
                      }}
                    />
                  </label>
                  <div className="flex items-center justify-between gap-2">
                    <div className="h-10 w-24 rounded border border-slate-200 bg-white flex items-center justify-center overflow-hidden p-1">
                      {composerSignatureUrl ? (
                        <img
                          src={composerSignatureUrl}
                          alt="Signature"
                          className="max-h-full max-w-full object-contain"
                        />
                      ) : (
                        <span className="text-[10px] text-slate-400">None</span>
                      )}
                    </div>
                    <div className="flex items-center gap-1">
                      <label className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
                        <ImagePlus className="w-3 h-3" />
                        Upload
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            e.target.value = '';
                            void handleUploadAsset(
                              f,
                              (url) => {
                                setComposerSignatureUrl(url);
                                setComposerShowSignature(true);
                                setSignerOverrideActive(true);
                              },
                              'Digital signature'
                            );
                          }}
                        />
                      </label>
                      {composerSignatureUrl && (
                        <button
                          type="button"
                          onClick={() => {
                            setComposerSignatureUrl('');
                            setComposerShowSignature(false);
                            setSignerOverrideActive(true);
                          }}
                          className="p-1 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 rounded"
                          title="Remove signature"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2">
                  <label className="flex items-center justify-between gap-2 cursor-pointer">
                    <span className="font-medium text-slate-700 dark:text-slate-300">Company Stamp</span>
                    <input
                      type="checkbox"
                      checked={composerShowStamp}
                      onChange={(e) => {
                        setComposerShowStamp(e.target.checked);
                        setSignerOverrideActive(true);
                      }}
                    />
                  </label>
                  <div className="flex items-center justify-between gap-2">
                    <div className="h-10 w-12 rounded border border-slate-200 bg-white flex items-center justify-center overflow-hidden p-1">
                      {composerStampUrl ? (
                        <img
                          src={composerStampUrl}
                          alt="Stamp"
                          className="max-h-full max-w-full object-contain"
                        />
                      ) : (
                        <span className="text-[10px] text-slate-400">None</span>
                      )}
                    </div>
                    <div className="flex items-center gap-1">
                      <label className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
                        <ImagePlus className="w-3 h-3" />
                        Upload
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            e.target.value = '';
                            void handleUploadAsset(
                              f,
                              (url) => {
                                setComposerStampUrl(url);
                                setComposerShowStamp(true);
                                setSignerOverrideActive(true);
                              },
                              'Company stamp'
                            );
                          }}
                        />
                      </label>
                      {composerStampUrl && (
                        <button
                          type="button"
                          onClick={() => {
                            setComposerStampUrl('');
                            setComposerShowStamp(false);
                            setSignerOverrideActive(true);
                          }}
                          className="p-1 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 rounded"
                          title="Remove stamp"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <div className="text-xs text-slate-500 truncate">
                Signer:{' '}
                <span className="font-medium text-slate-700 dark:text-slate-300">
                  {composerSignerName || '—'}
                </span>
              </div>
              {permissions.create ? (
                <button
                  type="submit"
                  disabled={issuing}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold rounded-lg bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <Download className="w-4 h-4" />
                  {issuing ? 'Issuing & Downloading...' : `Issue letter (${previewLtNumber})`}
                </button>
              ) : (
                <span className="text-xs text-slate-500">Read-only access</span>
              )}
            </div>
          </form>

          {/* Live Letterhead Preview */}
          <div className="lg:col-span-7 space-y-3">
            {matchingPriorLetters.length > 0 && (
              <div
                role="alert"
                className="flex items-start gap-3 px-4 py-3 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 text-xs"
              >
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="font-semibold">
                    Repeat letter warning — {recipientName.trim()} already has {matchingPriorLetters.length}{' '}
                    issued {typeMeta.label}
                    {matchingPriorLetters.length > 1 ? 's' : ''}
                  </div>
                  <div className="text-amber-800 dark:text-amber-300">
                    Latest issued:{' '}
                    <span className="font-mono font-semibold">{matchingPriorLetters[0].letterNumber}</span> on{' '}
                    <span className="font-mono">{matchingPriorLetters[0].issueDate}</span> (
                    {matchingPriorLetters[0].position}).
                  </div>
                </div>
              </div>
            )}

            <LetterSheetPreview
              branding={branding}
              letterNumber={`${previewLtNumber} (Preview)`}
              issueDate={issueDate || todayIso()}
              letterTitle={typeMeta.docTitle}
              letterType={letterType}
              recipientName={recipientName}
              empCode={isCandidateMode ? undefined : empCode.trim() || undefined}
              position={position}
              department={department}
              joiningDate={joiningDate}
              monthlySalary={effectiveShowSalary ? parsedSalaryInput : undefined}
              salaryInWords={salaryInWords}
              showSalary={effectiveShowSalary}
              bodyAboveSignature={bodyAboveSignature}
              acceptanceBelowSignature={acceptanceBelowSignature}
              signerName={composerSignerName || activeSigner.signerName}
              signerTitle={composerSignerTitle || activeSigner.signerTitle}
              signatureDataUrl={composerSignatureUrl}
              stampDataUrl={composerStampUrl}
              showDigitalSignature={composerShowSignature}
              showCompanyStamp={composerShowStamp}
            />
          </div>
        </div>
      </div>
    );
  }

  // ======================================================
  // RENDER: ISSUED LETTERS (HR › Operations › Issued letters)
  // ======================================================
  if (mode === 'issued_letters') {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="text-xs text-slate-500 dark:text-slate-400">
              <span>HR</span>
              <span className="mx-1.5">›</span>
              <span>Operations</span>
              <span className="mx-1.5">›</span>
              <span className="font-semibold text-slate-900 dark:text-slate-100">Issued letters</span>
            </div>
            <div className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Audit-logged records — authorized users can edit issued letters; every change is logged.</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={issuedSearch}
                onChange={(e) => setIssuedSearch(e.target.value)}
                placeholder="Search LT#, name, position..."
                className="pl-8 pr-3 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900 w-56"
              />
            </div>
            <select
              value={issuedTypeFilter}
              onChange={(e) => setIssuedTypeFilter(e.target.value as 'all' | HrLetterType)}
              className="px-3 py-1.5 text-xs border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900"
            >
              <option value="all">All letter types</option>
              {HR_LETTER_TYPES.map((t) => (
                <option key={t.key} value={t.key}>
                  {t.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-900">
                  <th className="py-3 px-5">LT Number</th>
                  <th className="py-3 px-4">Letter Kind</th>
                  <th className="py-3 px-4">Recipient</th>
                  <th className="py-3 px-4">Position &amp; Dept</th>
                  <th className="py-3 px-4 text-right">Monthly Salary</th>
                  <th className="py-3 px-4">Issue Date</th>
                  <th className="py-3 px-4">Signer</th>
                  <th className="py-3 px-5 text-right">Document</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                {sortedIssuedLetters.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-10 px-6 text-center text-sm text-slate-500">
                      No issued HR letters found. Create one from HR › Operations › New letter or + Letter on an
                      employee row.
                    </td>
                  </tr>
                ) : (
                  sortedIssuedLetters.map((letter) => {
                    const showSal = hasPrintableSalary(letter);
                    return (
                      <tr key={letter.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="py-3.5 px-5 font-mono font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                          {letter.letterNumber}
                        </td>
                        <td className="py-3.5 px-4 text-xs font-medium text-slate-700 dark:text-slate-300 whitespace-nowrap">
                          {getLetterTypeMeta(letter.letterType).label}
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="font-medium text-slate-900 dark:text-slate-100">{letter.recipientName}</div>
                          <div className="text-xs text-slate-500 font-mono">
                            {letter.empCode ? `${letter.empCode}` : 'Candidate'}
                          </div>
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="text-slate-800 dark:text-slate-200">{letter.position}</div>
                          <div className="text-xs text-slate-500">{letter.department}</div>
                        </td>
                        <td className="py-3.5 px-4 text-right">
                          {showSal ? (
                            <>
                              <div className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                                {formatPkrAmount(letter.monthlySalary || 0)}
                              </div>
                              <div
                                className="text-[11px] text-slate-500 max-w-[220px] truncate ml-auto"
                                title={letter.salaryInWords}
                              >
                                {letter.salaryInWords}
                              </div>
                            </>
                          ) : (
                            <span className="text-xs text-slate-400 italic">Not printed</span>
                          )}
                        </td>
                        <td className="py-3.5 px-4 font-mono tabular-nums text-xs text-slate-600 dark:text-slate-300 whitespace-nowrap">
                          {letter.issueDate}
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                            {letter.signerName}
                          </div>
                          <div className="text-[11px] text-slate-500">{letter.signerTitle}</div>
                        </td>
                        <td className="py-3.5 px-5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setPreviewModalLetter(letter)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                              title="View Issued Letter"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              View
                            </button>
                            {canEditLetters && (
                              <button
                                type="button"
                                onClick={() => openEditLetterModal(letter)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                                title="Edit Issued Letter"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                                Edit
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => downloadHrLetterPdf(letter, branding)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap shrink-0"
                            >
                              <Download className="w-3.5 h-3.5" />
                              PDF
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Issued Letter Preview Modal */}
        {previewModalLetter && (
          <div className="fixed inset-0 z-50 bg-slate-950/60 overflow-y-auto p-4 sm:p-6">
            <div className="max-w-3xl mx-auto space-y-3">
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-5 py-3 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {previewModalLetter.letterNumber} — {previewModalLetter.recipientName}
                  </div>
                  <div className="text-xs text-slate-500">
                    Issued on {previewModalLetter.issueDate} by {previewModalLetter.issuedByName}
                    {previewModalLetter.updatedByName
                      ? ` · Last edited by ${previewModalLetter.updatedByName}`
                      : ''}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {canEditLetters && (
                    <button
                      type="button"
                      onClick={() => openEditLetterModal(previewModalLetter)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      Edit Letter
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => downloadHrLetterPdf(previewModalLetter, branding)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    PDF
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewModalLetter(null)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    <X className="w-3.5 h-3.5" />
                    Close
                  </button>
                </div>
              </div>

              <LetterSheetPreview
                branding={branding}
                letterNumber={previewModalLetter.letterNumber}
                issueDate={previewModalLetter.issueDate}
                letterTitle={previewModalLetter.letterTitle}
                letterType={previewModalLetter.letterType}
                recipientName={previewModalLetter.recipientName}
                empCode={previewModalLetter.empCode}
                position={previewModalLetter.position}
                department={previewModalLetter.department}
                joiningDate={previewModalLetter.joiningDate}
                monthlySalary={previewModalLetter.monthlySalary}
                salaryInWords={previewModalLetter.salaryInWords}
                showSalary={previewModalLetter.showSalary}
                bodyAboveSignature={previewModalLetter.bodyAboveSignature}
                acceptanceBelowSignature={previewModalLetter.acceptanceBelowSignature}
                signerName={previewModalLetter.signerName}
                signerTitle={previewModalLetter.signerTitle}
                signatureDataUrl={previewModalLetter.signatureDataUrl}
                stampDataUrl={previewModalLetter.stampDataUrl}
                showDigitalSignature={previewModalLetter.showDigitalSignature}
                showCompanyStamp={previewModalLetter.showCompanyStamp}
              />
            </div>
          </div>
        )}

        {/* Edit Issued Letter Modal */}
        {editingLetter && editDraft && editDerived && (
          <div className="fixed inset-0 z-50 bg-slate-950/65 overflow-y-auto p-4 sm:p-6">
            <div className="max-w-6xl mx-auto space-y-3">
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-5 py-3 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Edit Issued Letter — {editingLetter.letterNumber}
                  </div>
                  <div className="text-xs text-slate-500">
                    Reference number {editingLetter.letterNumber} stays unchanged; edits are recorded in Activity Audit Log.
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={savingEdit}
                    onClick={() => void handleSaveEditedLetter(false)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                  >
                    <Save className="w-3.5 h-3.5" />
                    {savingEdit ? 'Saving...' : 'Save Changes'}
                  </button>
                  <button
                    type="button"
                    disabled={savingEdit}
                    onClick={() => void handleSaveEditedLetter(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 disabled:opacity-50 whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    {savingEdit ? 'Saving...' : 'Save & Download PDF'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingLetter(null);
                      setEditDraft(null);
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    <X className="w-3.5 h-3.5" />
                    Cancel
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-3.5 text-xs">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Letter Kind *
                      </label>
                      <select
                        value={editDraft.letterType}
                        onChange={(e) =>
                          setEditDraft((d) =>
                            d ? { ...d, letterType: e.target.value as HrLetterType } : d
                          )
                        }
                        className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                      >
                        {HR_LETTER_TYPES.map((t) => (
                          <option key={t.key} value={t.key}>
                            {t.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Employee Code
                      </label>
                      <input
                        value={editDraft.empCode}
                        onChange={(e) =>
                          setEditDraft((d) => (d ? { ...d, empCode: e.target.value } : d))
                        }
                        placeholder="Optional"
                        className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Recipient Name *
                      </label>
                      <input
                        value={editDraft.recipientName}
                        onChange={(e) =>
                          setEditDraft((d) => (d ? { ...d, recipientName: e.target.value } : d))
                        }
                        className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Recipient Email
                      </label>
                      <input
                        type="email"
                        value={editDraft.recipientEmail}
                        onChange={(e) =>
                          setEditDraft((d) => (d ? { ...d, recipientEmail: e.target.value } : d))
                        }
                        className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Position *
                      </label>
                      <input
                        value={editDraft.position}
                        onChange={(e) =>
                          setEditDraft((d) => (d ? { ...d, position: e.target.value } : d))
                        }
                        className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Department *
                      </label>
                      <input
                        value={editDraft.department}
                        onChange={(e) =>
                          setEditDraft((d) => (d ? { ...d, department: e.target.value } : d))
                        }
                        className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Joining Date *
                      </label>
                      <input
                        type="date"
                        value={editDraft.joiningDate}
                        onChange={(e) =>
                          setEditDraft((d) => (d ? { ...d, joiningDate: e.target.value } : d))
                        }
                        className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Issue Date *
                      </label>
                      <input
                        type="date"
                        value={editDraft.issueDate}
                        onChange={(e) =>
                          setEditDraft((d) => (d ? { ...d, issueDate: e.target.value } : d))
                        }
                        className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono"
                      />
                    </div>
                  </div>

                  {/* Optional Salary */}
                  <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="font-medium text-slate-700 dark:text-slate-300">
                        Monthly Salary (PKR) <span className="text-slate-400 font-normal">(Optional)</span>
                      </label>
                      <label className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-400 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={editDraft.includeSalary}
                          onChange={(e) =>
                            setEditDraft((d) => (d ? { ...d, includeSalary: e.target.checked } : d))
                          }
                        />
                        Print salary
                      </label>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        min="0"
                        step="1"
                        placeholder="Leave blank to omit salary from print"
                        value={editDraft.monthlySalaryStr}
                        onChange={(e) => {
                          const val = e.target.value;
                          setEditDraft((d) =>
                            d
                              ? {
                                  ...d,
                                  monthlySalaryStr: val,
                                  includeSalary: Number(val) > 0 ? true : d.includeSalary,
                                }
                              : d
                          );
                        }}
                        className="w-full px-3 py-1.5 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-mono tabular-nums"
                      />
                      {editDraft.monthlySalaryStr && (
                        <button
                          type="button"
                          onClick={() =>
                            setEditDraft((d) =>
                              d ? { ...d, monthlySalaryStr: '', includeSalary: false } : d
                            )
                          }
                          className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {editDerived.showSalary
                        ? `In words: ${editDerived.salaryInWords}`
                        : 'Salary omitted from letter and PDF.'}
                    </div>
                  </div>

                  {/* Body Text */}
                  <div>
                    <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Letter Text *
                    </label>
                    <textarea
                      rows={9}
                      value={editDraft.bodyText}
                      onChange={(e) =>
                        setEditDraft((d) => (d ? { ...d, bodyText: e.target.value } : d))
                      }
                      className="w-full px-3 py-2 text-xs leading-relaxed border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-sans"
                    />
                  </div>

                  {/* Signer, Digital Signature & Stamp */}
                  <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-800 dark:text-slate-200">
                        Signer, Digital Signature &amp; Stamp
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setEditDraft((d) =>
                            d
                              ? {
                                  ...d,
                                  signerName: activeSigner.signerName,
                                  signerTitle: activeSigner.signerTitle,
                                  signatureDataUrl: activeSigner.signatureDataUrl,
                                  stampDataUrl: activeSigner.stampDataUrl,
                                  showDigitalSignature: activeSigner.showDigitalSignature,
                                  showCompanyStamp: activeSigner.showCompanyStamp,
                                }
                              : d
                          )
                        }
                        className="text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:underline"
                      >
                        Load configured default
                      </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        value={editDraft.signerName}
                        onChange={(e) =>
                          setEditDraft((d) => (d ? { ...d, signerName: e.target.value } : d))
                        }
                        placeholder="Signer Name"
                        className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
                      />
                      <input
                        value={editDraft.signerTitle}
                        onChange={(e) =>
                          setEditDraft((d) => (d ? { ...d, signerTitle: e.target.value } : d))
                        }
                        placeholder="Signer Designation"
                        className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-950"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div className="p-2 rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-1.5">
                        <label className="flex items-center justify-between cursor-pointer">
                          <span className="font-medium">Digital Signature</span>
                          <input
                            type="checkbox"
                            checked={editDraft.showDigitalSignature}
                            onChange={(e) =>
                              setEditDraft((d) =>
                                d ? { ...d, showDigitalSignature: e.target.checked } : d
                              )
                            }
                          />
                        </label>
                        <div className="flex items-center justify-between gap-1">
                          <label className="inline-flex items-center gap-1 px-2 py-1 text-[11px] rounded border border-slate-200 dark:border-slate-700 cursor-pointer">
                            <ImagePlus className="w-3 h-3" />
                            Upload
                            <input
                              type="file"
                              accept="image/*"
                              className="hidden"
                              onChange={(e) => {
                                const f = e.target.files?.[0];
                                e.target.value = '';
                                void handleUploadAsset(
                                  f,
                                  (url) =>
                                    setEditDraft((d) =>
                                      d
                                        ? {
                                            ...d,
                                            signatureDataUrl: url,
                                            showDigitalSignature: true,
                                          }
                                        : d
                                    ),
                                  'Digital signature'
                                );
                              }}
                            />
                          </label>
                          {editDraft.signatureDataUrl && (
                            <button
                              type="button"
                              onClick={() =>
                                setEditDraft((d) =>
                                  d
                                    ? {
                                        ...d,
                                        signatureDataUrl: '',
                                        showDigitalSignature: false,
                                      }
                                    : d
                                )
                              }
                              className="text-[11px] text-red-600 hover:underline"
                            >
                              Remove
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="p-2 rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-1.5">
                        <label className="flex items-center justify-between cursor-pointer">
                          <span className="font-medium">Company Stamp</span>
                          <input
                            type="checkbox"
                            checked={editDraft.showCompanyStamp}
                            onChange={(e) =>
                              setEditDraft((d) =>
                                d ? { ...d, showCompanyStamp: e.target.checked } : d
                              )
                            }
                          />
                        </label>
                        <div className="flex items-center justify-between gap-1">
                          <label className="inline-flex items-center gap-1 px-2 py-1 text-[11px] rounded border border-slate-200 dark:border-slate-700 cursor-pointer">
                            <ImagePlus className="w-3 h-3" />
                            Upload
                            <input
                              type="file"
                              accept="image/*"
                              className="hidden"
                              onChange={(e) => {
                                const f = e.target.files?.[0];
                                e.target.value = '';
                                void handleUploadAsset(
                                  f,
                                  (url) =>
                                    setEditDraft((d) =>
                                      d
                                        ? {
                                            ...d,
                                            stampDataUrl: url,
                                            showCompanyStamp: true,
                                          }
                                        : d
                                    ),
                                  'Company stamp'
                                );
                              }}
                            />
                          </label>
                          {editDraft.stampDataUrl && (
                            <button
                              type="button"
                              onClick={() =>
                                setEditDraft((d) =>
                                  d
                                    ? { ...d, stampDataUrl: '', showCompanyStamp: false }
                                    : d
                                )
                              }
                              className="text-[11px] text-red-600 hover:underline"
                            >
                              Remove
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="lg:col-span-7">
                  <LetterSheetPreview
                    branding={branding}
                    letterNumber={editingLetter.letterNumber}
                    issueDate={editDraft.issueDate}
                    letterTitle={editDerived.typeMeta.docTitle}
                    letterType={editDraft.letterType}
                    recipientName={editDraft.recipientName}
                    empCode={editDraft.empCode || undefined}
                    position={editDraft.position}
                    department={editDraft.department}
                    joiningDate={editDraft.joiningDate}
                    monthlySalary={editDerived.showSalary ? editDerived.salaryNum : undefined}
                    salaryInWords={editDerived.salaryInWords}
                    showSalary={editDerived.showSalary}
                    bodyAboveSignature={editDerived.bodyAboveSignature}
                    acceptanceBelowSignature={editDerived.acceptanceBelowSignature}
                    signerName={editDraft.signerName}
                    signerTitle={editDraft.signerTitle}
                    signatureDataUrl={editDraft.signatureDataUrl}
                    stampDataUrl={editDraft.stampDataUrl}
                    showDigitalSignature={editDraft.showDigitalSignature}
                    showCompanyStamp={editDraft.showCompanyStamp}
                  />
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ======================================================
  // RENDER: CONFIGURATION (HR › Configuration › Letter wording and signer)
  // ======================================================
  return (
    <div className="space-y-6">
      <div className="text-xs text-slate-500 dark:text-slate-400">
        <span>HR</span>
        <span className="mx-1.5">›</span>
        <span>Configuration</span>
        <span className="mx-1.5">›</span>
        <span className="font-semibold text-slate-900 dark:text-slate-100">Letter wording and signer</span>
      </div>

      {!isAdmin && (
        <div className="px-4 py-3 text-xs border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 rounded-lg">
          Only Administrators can modify standard letter wording, signature, stamp, or default signer.
        </div>
      )}

      {/* Signer Name, Designation, Digital Signature & Company Stamp */}
      <form
        onSubmit={handleSaveSigner}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6 space-y-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
          <div className="flex items-center gap-2">
            <UserCheck className="w-4 h-4 text-slate-500" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Authorized Signer, Digital Signature &amp; Company Stamp
              </h3>
              <p className="text-xs text-slate-500">
                Default signatory name, designation, digital signature, and company stamp used on HR letters (also editable per letter).
              </p>
            </div>
          </div>
          {hrLetterConfig?.updatedByName && (
            <div className="text-xs text-slate-500">Last updated by {hrLetterConfig.updatedByName}</div>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Signer&apos;s Name *
            </label>
            <input
              required
              disabled={!isAdmin}
              value={signerNameInput}
              onChange={(e) => setSignerNameInput(e.target.value)}
              placeholder="e.g. Mahmood Ahmad"
              className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 disabled:opacity-60"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              Signer&apos;s Designation / Title *
            </label>
            <input
              required
              disabled={!isAdmin}
              value={signerTitleInput}
              onChange={(e) => setSignerTitleInput(e.target.value)}
              placeholder="e.g. Chief Executive Officer"
              className="w-full px-3 py-2 border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 disabled:opacity-60"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          {/* Digital Signature Upload */}
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="font-semibold text-slate-900 dark:text-slate-100">Digital Signature</div>
                <div className="text-[11px] text-slate-500">
                  Transparent PNG recommended; printed above the signer line.
                </div>
              </div>
              <label className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!isAdmin}
                  checked={configShowSignature}
                  onChange={(e) => setConfigShowSignature(e.target.checked)}
                />
                Show by default
              </label>
            </div>
            <div className="flex items-center justify-between gap-3">
              <div className="w-44 h-16 rounded-lg border border-slate-200 dark:border-slate-700 bg-white flex items-center justify-center overflow-hidden p-1.5">
                {configSignatureUrl ? (
                  <img
                    src={configSignatureUrl}
                    alt="Digital signature"
                    className="max-h-full max-w-full object-contain"
                  />
                ) : (
                  <span className="text-[11px] text-slate-400">No signature uploaded</span>
                )}
              </div>
              {isAdmin && (
                <div className="flex items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap">
                    <ImagePlus className="w-3.5 h-3.5" />
                    Upload Signature
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        e.target.value = '';
                        void handleUploadAsset(
                          f,
                          (url) => {
                            setConfigSignatureUrl(url);
                            setConfigShowSignature(true);
                          },
                          'Digital signature'
                        );
                      }}
                    />
                  </label>
                  {configSignatureUrl && (
                    <button
                      type="button"
                      onClick={() => {
                        setConfigSignatureUrl('');
                        setConfigShowSignature(false);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-200 dark:border-red-900 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> Remove
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Company Stamp Upload */}
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="font-semibold text-slate-900 dark:text-slate-100">Company Stamp / Seal</div>
                <div className="text-[11px] text-slate-500">
                  Transparent PNG recommended; printed beside the signature block.
                </div>
              </div>
              <label className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={!isAdmin}
                  checked={configShowStamp}
                  onChange={(e) => setConfigShowStamp(e.target.checked)}
                />
                Show by default
              </label>
            </div>
            <div className="flex items-center justify-between gap-3">
              <div className="w-32 h-16 rounded-lg border border-slate-200 dark:border-slate-700 bg-white flex items-center justify-center overflow-hidden p-1.5">
                {configStampUrl ? (
                  <img
                    src={configStampUrl}
                    alt="Company stamp"
                    className="max-h-full max-w-full object-contain"
                  />
                ) : (
                  <span className="text-[11px] text-slate-400">No stamp</span>
                )}
              </div>
              {isAdmin && (
                <div className="flex items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap">
                    <ImagePlus className="w-3.5 h-3.5" />
                    Upload Stamp
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        e.target.value = '';
                        void handleUploadAsset(
                          f,
                          (url) => {
                            setConfigStampUrl(url);
                            setConfigShowStamp(true);
                          },
                          'Company stamp'
                        );
                      }}
                    />
                  </label>
                  {configStampUrl && (
                    <button
                      type="button"
                      onClick={() => {
                        setConfigStampUrl('');
                        setConfigShowStamp(false);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-red-200 dark:border-red-900 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> Remove
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Compact Signatory Preview */}
        <div className="p-4 rounded-lg bg-white text-slate-900 border border-slate-200 flex flex-wrap items-end gap-6">
          <div>
            <div className="text-[11px] text-slate-500 mb-1">
              For {branding.companyName || 'POWERSOFT360'},
            </div>
            {configShowSignature && configSignatureUrl ? (
              <div className="h-12 flex items-end pb-1">
                <img
                  src={configSignatureUrl}
                  alt="Signature preview"
                  className="max-h-12 max-w-[160px] object-contain"
                />
              </div>
            ) : (
              <div className="h-8" />
            )}
            <div className="w-52 border-t border-slate-400 pt-1">
              <div className="text-xs font-semibold text-slate-900">{signerNameInput || '—'}</div>
              <div className="text-[11px] text-slate-600">{signerTitleInput || '—'}</div>
            </div>
          </div>
          {configShowStamp && configStampUrl && (
            <img
              src={configStampUrl}
              alt="Stamp preview"
              className="w-[2.5in] max-w-full h-[1.25in] object-contain opacity-90"
            />
          )}
        </div>

        {isAdmin && (
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={savingSigner || !isSignerDirty}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 disabled:opacity-50 whitespace-nowrap"
            >
              <Save className="w-3.5 h-3.5" />
              {savingSigner ? 'Saving Signer...' : 'Save Signer, Signature & Stamp'}
            </button>
          </div>
        )}
      </form>

      {/* Standard Wording Templates */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
          <div className="flex items-center gap-2">
            <FileText className="w-4 h-4 text-slate-500" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Standard Letter Wording</h3>
              <p className="text-xs text-slate-500">
                Customize default templates for each letter kind. Text after a line of{' '}
                <span className="font-mono font-semibold">----</span> prints below the company signature.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
            {HR_LETTER_TYPES.map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => setConfigType(t.key)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  configType === t.key
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {/* Placeholder Insertion Toolbar */}
        <div className="space-y-1.5">
          <div className="text-[11px] font-medium text-slate-500">Click a placeholder to insert into wording:</div>
          <div className="flex flex-wrap gap-1.5">
            {TEMPLATE_TOKENS.map((item) => (
              <button
                key={item.token}
                type="button"
                disabled={!isAdmin}
                onClick={() => insertTokenIntoWording(item.token)}
                className="px-2.5 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 font-mono disabled:opacity-50 whitespace-nowrap"
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        <textarea
          ref={configTextareaRef}
          rows={14}
          disabled={!isAdmin}
          value={activeConfigText}
          onChange={(e) =>
            setWordingDrafts((prev) => ({
              ...prev,
              [configType]: e.target.value,
            }))
          }
          className="w-full px-3.5 py-3 text-xs leading-relaxed border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950 font-sans disabled:opacity-60"
        />

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex items-center gap-2 text-xs text-slate-500">
            {activeConfigText.split(/\r?\n/).some((line) => /^-{4,}$/.test(line.trim())) ? (
              <>
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                <span>
                  Includes <span className="font-mono">----</span> acceptance section below company signature.
                </span>
              </>
            ) : (
              <>
                <Sparkles className="w-3.5 h-3.5 text-slate-400" />
                <span>
                  Add <span className="font-mono">----</span> on its own line if an employee acceptance section is
                  needed.
                </span>
              </>
            )}
          </div>

          {isAdmin && (
            <div className="flex flex-wrap items-center gap-2">
              {isWordingDirty && (
                <button
                  type="button"
                  onClick={() =>
                    setWordingDrafts((prev) => ({
                      ...prev,
                      [configType]: savedConfigText,
                    }))
                  }
                  className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                >
                  Discard Unsaved Edits
                </button>
              )}
              <button
                type="button"
                disabled={savingWording || !isCustomComparedToDefault}
                onClick={handleRevertToDefaultWording}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Revert to Default Wording
              </button>
              <button
                type="button"
                disabled={savingWording || !isWordingDirty}
                onClick={handleSaveWording}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 disabled:opacity-50 whitespace-nowrap"
              >
                <Save className="w-3.5 h-3.5" />
                {savingWording ? 'Saving...' : 'Save Standard Wording'}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
