import React, { useEffect, useState } from 'react';
import { Building2, Check, Download, ImagePlus, Printer, RefreshCw, Save, X } from 'lucide-react';
import {
  Account,
  CompanyBankAccount,
  CompanyProfile,
  Customer,
  Invoice,
  isInvoicePosted,
  Project,
} from '../types/cms';
import { compressLogoFileToDataUrl } from '../utils/logoImage';
import {
  downloadCashReceiptsPdf,
  downloadServiceInvoicesPdf,
  InvoicePrintLayout,
  resolvePrintableInvoiceBankAccounts,
  triggerBrowserPrint,
} from '../utils/invoicePdf';

export interface CompanyBranding {
  companyName: string;
  tagline: string;
  addressLine1: string;
  addressLine2: string;
  addressLine3: string;
  phone: string;
  email?: string;
  letterEmail?: string;
  website?: string;
  taxId?: string;
  logoDataUrl?: string;
}

export const DEFAULT_BRANDING: CompanyBranding = {
  companyName: 'POWERSOFT360',
  tagline: 'Innovation to move forward!',
  addressLine1: 'MARKAZ IBN-E-ABBAS ROAD,',
  addressLine2: 'NEAR JINNAH PARK, G.T ROAD',
  addressLine3: 'GUJRANWALA',
  phone: '055-4556056, 055-4270365',
  email: 'billing@powersoft360.com',
  letterEmail: '',
  website: 'www.powersoft360.com',
  taxId: '',
  logoDataUrl: '',
};

export const DEFAULT_COMPANY_LOGO_URL = '/assets/aistudio/PS360_f1054ca6.png';
export const APP_ICON_URL = '/app-icon.png?v=3';

const BRANDING_STORAGE_KEY = 'axiomledger_company_branding';
export const BRANDING_UPDATED_EVENT = 'powercrm_branding_updated';

type GlobalBrandingSaver = (next: CompanyBranding) => Promise<void>;
let registeredBrandingSaver: GlobalBrandingSaver | null = null;

export function registerCompanyBrandingSaver(saver: GlobalBrandingSaver | null): void {
  registeredBrandingSaver = saver;
}

export async function persistCompanyBrandingGlobally(next: CompanyBranding): Promise<boolean> {
  saveCompanyBranding(next);
  if (!registeredBrandingSaver) return false;
  await registeredBrandingSaver(next);
  return true;
}

export function companyProfileToBranding(profile: CompanyProfile | null | undefined): CompanyBranding {
  if (!profile) return loadCompanyBranding();
  const line3Parts = [profile.addressLine3, profile.city, profile.country]
    .map((v) => (v || '').trim())
    .filter(Boolean);
  return {
    companyName: profile.companyName || DEFAULT_BRANDING.companyName,
    tagline: profile.tagline ?? '',
    addressLine1: profile.addressLine1 || '',
    addressLine2: profile.addressLine2 || '',
    addressLine3: line3Parts.join(', '),
    phone: profile.phone || '',
    email: profile.email || '',
    letterEmail: profile.letterEmail || '',
    website: profile.website || '',
    taxId: profile.taxId || '',
    logoDataUrl: profile.logoDataUrl || '',
  };
}

export function loadCompanyBranding(): CompanyBranding {
  try {
    const raw = localStorage.getItem(BRANDING_STORAGE_KEY);
    if (!raw) return DEFAULT_BRANDING;
    const parsed = JSON.parse(raw) as Partial<CompanyBranding>;
    return { ...DEFAULT_BRANDING, ...parsed };
  } catch {
    return DEFAULT_BRANDING;
  }
}

export function saveCompanyBranding(b: CompanyBranding): void {
  try {
    localStorage.setItem(BRANDING_STORAGE_KEY, JSON.stringify(b));
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent<CompanyBranding>(BRANDING_UPDATED_EVENT, { detail: b }));
    }
  } catch {
    // ignore storage quota errors
  }
}

export function useCompanyBranding(companyProfile?: CompanyProfile | null) {
  const [branding, setBranding] = useState<CompanyBranding>(() =>
    companyProfile ? companyProfileToBranding(companyProfile) : loadCompanyBranding()
  );

  useEffect(() => {
    if (companyProfile) {
      setBranding(companyProfileToBranding(companyProfile));
    } else {
      setBranding(loadCompanyBranding());
    }
  }, [companyProfile]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleCustom = (ev: Event) => {
      const detail = (ev as CustomEvent<CompanyBranding>).detail;
      setBranding(detail || loadCompanyBranding());
    };
    const handleStorage = (ev: StorageEvent) => {
      if (ev.key === BRANDING_STORAGE_KEY) {
        setBranding(loadCompanyBranding());
      }
    };
    window.addEventListener(BRANDING_UPDATED_EVENT, handleCustom);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener(BRANDING_UPDATED_EVENT, handleCustom);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  return [branding, setBranding] as const;
}

const ONES = [
  '',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen',
];

const TENS = [
  '',
  '',
  'Twenty',
  'Thirty',
  'Forty',
  'Fifty',
  'Sixty',
  'Seventy',
  'Eighty',
  'Ninety',
];

function threeDigitsToWords(n: number): string {
  const parts: string[] = [];
  const hundreds = Math.floor(n / 100);
  const rem = n % 100;
  if (hundreds > 0) parts.push(`${ONES[hundreds]} Hundred`);
  if (rem > 0) {
    if (rem < 20) {
      parts.push(ONES[rem]);
    } else {
      const t = Math.floor(rem / 10);
      const o = rem % 10;
      parts.push(o > 0 ? `${TENS[t]}-${ONES[o]}` : TENS[t]);
    }
  }
  return parts.join(' ');
}

export function numberToWords(num: number): string {
  const rounded = Math.round((Number(num) || 0) * 100);
  const whole = Math.floor(rounded / 100);
  const paisa = rounded % 100;

  if (whole === 0 && paisa === 0) return 'Zero';

  const scales = ['', 'Thousand', 'Million', 'Billion'];
  let n = whole;
  let scaleIdx = 0;
  const chunks: string[] = [];

  while (n > 0 && scaleIdx < scales.length) {
    const chunk = n % 1000;
    if (chunk > 0) {
      const w = threeDigitsToWords(chunk);
      chunks.unshift(scales[scaleIdx] ? `${w} ${scales[scaleIdx]}` : w);
    }
    n = Math.floor(n / 1000);
    scaleIdx++;
  }

  let result = chunks.join(' ') || 'Zero';
  if (paisa > 0) {
    result += ` and ${threeDigitsToWords(paisa)} Paisa`;
  }
  return result;
}

export function formatDmySlash(isoDate: string): string {
  const parts = (isoDate || '').split('-');
  if (parts.length !== 3) return isoDate;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const monthIdx = Number(parts[1]) - 1;
  if (monthIdx >= 0 && monthIdx < 12) {
    return `${parts[2]} ${months[monthIdx]} ${parts[0]}`;
  }
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

export function formatReceiptPrintDate(dt = new Date()): string {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const dd = String(dt.getDate()).padStart(2, '0');
  const mmm = months[dt.getMonth()];
  const yyyy = dt.getFullYear();
  let hours = dt.getHours();
  const ampm = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12 || 12;
  const hh = String(hours).padStart(2, '0');
  const min = String(dt.getMinutes()).padStart(2, '0');
  return `${dd} ${mmm} ${yyyy}, ${hh}:${min} ${ampm}`;
}

function fmtAmount(n: number): string {
  return (Number(n) || 0).toLocaleString('en-PK', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function cleanAddressLines(branding: CompanyBranding): string {
  return [branding.addressLine1, branding.addressLine2, branding.addressLine3]
    .map((s) => (s || '').trim())
    .filter(Boolean)
    .join(' ');
}

export const PowersoftLogo: React.FC<{ branding: CompanyBranding; compact?: boolean }> = ({
  branding,
  compact = false,
}) => {
  const logoSrc = branding.logoDataUrl || DEFAULT_COMPANY_LOGO_URL;
  return (
    <div className="inline-flex items-center select-none">
      <div className="inline-flex items-center rounded-lg bg-white p-1">
        <img
          src={logoSrc}
          alt={branding.companyName || DEFAULT_BRANDING.companyName}
          referrerPolicy="no-referrer"
          className={
            compact
              ? 'h-11 print:h-9 w-auto max-w-[190px] object-contain'
              : 'h-14 print:h-10 w-auto max-w-[230px] object-contain'
          }
        />
      </div>
    </div>
  );
};

export const BrandingToolbarPanel: React.FC<{
  branding: CompanyBranding;
  onChange: (next: CompanyBranding) => void;
  title: string;
  countLabel?: string;
  onPrint?: () => void;
  onSavePdf?: () => Promise<string | void> | void;
  onClose: () => void;
  companyProfile?: CompanyProfile | null;
  printLayout?: InvoicePrintLayout;
  onChangePrintLayout?: (next: InvoicePrintLayout) => void;
  topMarginIn?: string;
  bottomMarginIn?: string;
  onChangeTopMarginIn?: (val: string) => void;
  onChangeBottomMarginIn?: (val: string) => void;
}> = ({
  branding,
  onChange,
  title,
  countLabel,
  onPrint,
  onSavePdf,
  onClose,
  companyProfile,
  printLayout,
  onChangePrintLayout,
  topMarginIn = '2.5',
  bottomMarginIn = '3',
  onChangeTopMarginIn,
  onChangeBottomMarginIn,
}) => {
  const [editBrand, setEditBrand] = useState(false);
  const [savingGlobal, setSavingGlobal] = useState(false);
  const [savingPdf, setSavingPdf] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  const showTempNote = (msg: string, ms = 4500) => {
    setStatusNote(msg);
    setTimeout(() => setStatusNote(null), ms);
  };

  const handleSavePdfClick = async (customMessage?: string) => {
    if (!onSavePdf) return;
    setSavingPdf(true);
    try {
      const savedName = await onSavePdf();
      showTempNote(
        customMessage ||
          (typeof savedName === 'string' && savedName
            ? `Saved ${savedName}`
            : 'PDF downloaded.')
      );
    } catch (err) {
      showTempNote(err instanceof Error ? err.message : 'Unable to generate PDF.');
    } finally {
      setSavingPdf(false);
    }
  };

  const handlePrintClick = () => {
    let beforePrintFired = false;
    const onBeforePrint = () => {
      beforePrintFired = true;
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('beforeprint', onBeforePrint, { once: true });
    }
    const ok = triggerBrowserPrint();
    if (typeof window !== 'undefined') {
      window.setTimeout(() => {
        window.removeEventListener('beforeprint', onBeforePrint);
        if (!ok || (!beforePrintFired && window.self !== window.top)) {
          showTempNote(
            'If your printer dialog was blocked inside this preview frame, open the app in a standalone browser tab to print or click Save PDF.',
            6000
          );
        }
      }, 650);
    }
    if (ok) {
      onPrint?.();
    }
  };

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressLogoFileToDataUrl(file);
      const next = { ...branding, logoDataUrl: compressed };
      onChange(next);
      setSavingGlobal(true);
      const savedCloud = await persistCompanyBrandingGlobally(next);
      setStatusNote(
        savedCloud
          ? 'Saved company logo across all reports & workspace.'
          : 'Saved company logo for this browser.'
      );
      setTimeout(() => setStatusNote(null), 4000);
    } catch (err) {
      setStatusNote(err instanceof Error ? err.message : 'Unable to upload logo image.');
    } finally {
      setSavingGlobal(false);
      e.target.value = '';
    }
  };

  const handleSaveGlobally = async () => {
    setSavingGlobal(true);
    try {
      const savedCloud = await persistCompanyBrandingGlobally(branding);
      setStatusNote(
        savedCloud
          ? 'Saved company logo & letterhead across all reports.'
          : 'Saved letterhead settings locally.'
      );
      setTimeout(() => setStatusNote(null), 4000);
    } catch (err) {
      setStatusNote(err instanceof Error ? err.message : 'Unable to save company header.');
    } finally {
      setSavingGlobal(false);
    }
  };

  return (
    <div className="print:hidden sticky top-0 z-20 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-6 py-3 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</div>
          {countLabel && <div className="text-xs text-slate-500 dark:text-slate-400">{countLabel}</div>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {printLayout && onChangePrintLayout && (
            <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
              <button
                type="button"
                onClick={() => onChangePrintLayout('corporate')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  printLayout === 'corporate'
                    ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                }`}
              >
                Corporate A4
              </button>
              <button
                type="button"
                onClick={() => onChangePrintLayout('letterpad')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  printLayout === 'letterpad'
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                }`}
              >
                Letterpad (2.5&quot; / 3&quot;)
              </button>
            </div>
          )}
          {printLayout !== 'letterpad' && (
            <button
              type="button"
              onClick={() => setEditBrand((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Building2 className="w-3.5 h-3.5" />
              {editBrand ? 'Hide Company Header Setup' : 'Company Logo & Letterhead'}
            </button>
          )}
          {onSavePdf && (
            <button
              type="button"
              disabled={savingPdf}
              onClick={() => handleSavePdfClick()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg border border-sky-600 bg-sky-600 text-white hover:bg-sky-700 disabled:opacity-50 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              {savingPdf ? 'Generating PDF...' : 'Save PDF'}
            </button>
          )}
          <button
            type="button"
            onClick={handlePrintClick}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold rounded-lg bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 whitespace-nowrap"
          >
            <Printer className="w-3.5 h-3.5" />
            {onSavePdf ? 'Print' : 'Print / Save PDF'}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <X className="w-3.5 h-3.5" />
            Close
          </button>
        </div>
      </div>
      {printLayout === 'letterpad' && onChangeTopMarginIn && onChangeBottomMarginIn && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-3 py-2 rounded-lg bg-indigo-50/70 dark:bg-indigo-950/30 border border-indigo-200 dark:border-indigo-800 text-xs">
          <div className="text-indigo-900 dark:text-indigo-200 font-medium">
            Pre-Printed Letterpad Mode — No company header or footer printed; Bill No &amp; Print Date printed inside body margins.
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300">
              <span>Top Margin (in):</span>
              <input
                type="number"
                step="0.1"
                min="0.2"
                max="4.5"
                value={topMarginIn}
                onChange={(e) => onChangeTopMarginIn(e.target.value)}
                className="w-16 px-2 py-1 border border-indigo-300 dark:border-indigo-700 rounded bg-white dark:bg-slate-900 font-mono text-right"
              />
            </label>
            <label className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300">
              <span>Bottom Margin (in):</span>
              <input
                type="number"
                step="0.1"
                min="0.2"
                max="4.5"
                value={bottomMarginIn}
                onChange={(e) => onChangeBottomMarginIn(e.target.value)}
                className="w-16 px-2 py-1 border border-indigo-300 dark:border-indigo-700 rounded bg-white dark:bg-slate-900 font-mono text-right"
              />
            </label>
          </div>
        </div>
      )}
      {statusNote && !editBrand && (
        <div className="text-xs text-emerald-700 dark:text-emerald-400 font-medium flex items-center gap-1.5">
          <Check className="w-3.5 h-3.5 shrink-0" />
          <span>{statusNote}</span>
        </div>
      )}

      {editBrand && (
        <div className="p-4 bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 rounded-lg grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div>
            <label className="block text-slate-500 mb-1">Company Name</label>
            <input
              value={branding.companyName}
              onChange={(e) => {
                const next = { ...branding, companyName: e.target.value };
                onChange(next);
                saveCompanyBranding(next);
              }}
              className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-900"
            />
          </div>
          <div>
            <label className="block text-slate-500 mb-1">Tagline</label>
            <input
              value={branding.tagline}
              onChange={(e) => {
                const next = { ...branding, tagline: e.target.value };
                onChange(next);
                saveCompanyBranding(next);
              }}
              className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-900"
            />
          </div>
          <div>
            <label className="block text-slate-500 mb-1">Telephone</label>
            <input
              value={branding.phone}
              onChange={(e) => {
                const next = { ...branding, phone: e.target.value };
                onChange(next);
                saveCompanyBranding(next);
              }}
              className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-900"
            />
          </div>
          <div>
            <label className="block text-slate-500 mb-1">Address Line 1</label>
            <input
              value={branding.addressLine1}
              onChange={(e) => {
                const next = { ...branding, addressLine1: e.target.value };
                onChange(next);
                saveCompanyBranding(next);
              }}
              className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-900"
            />
          </div>
          <div>
            <label className="block text-slate-500 mb-1">Address Line 2</label>
            <input
              value={branding.addressLine2}
              onChange={(e) => {
                const next = { ...branding, addressLine2: e.target.value };
                onChange(next);
                saveCompanyBranding(next);
              }}
              className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-900"
            />
          </div>
          <div>
            <label className="block text-slate-500 mb-1">City / Address Line 3</label>
            <input
              value={branding.addressLine3}
              onChange={(e) => {
                const next = { ...branding, addressLine3: e.target.value };
                onChange(next);
                saveCompanyBranding(next);
              }}
              className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-900"
            />
          </div>
          <div>
            <label className="block text-slate-500 mb-1">Billing Email</label>
            <input
              value={branding.email || ''}
              onChange={(e) => {
                const next = { ...branding, email: e.target.value };
                onChange(next);
                saveCompanyBranding(next);
              }}
              placeholder="billing@company.com"
              className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-900"
            />
          </div>
          <div>
            <label className="block text-slate-500 mb-1">Website</label>
            <input
              value={branding.website || ''}
              onChange={(e) => {
                const next = { ...branding, website: e.target.value };
                onChange(next);
                saveCompanyBranding(next);
              }}
              placeholder="www.company.com"
              className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-900"
            />
          </div>
          <div>
            <label className="block text-slate-500 mb-1">NTN / Tax Registration (Optional)</label>
            <input
              value={branding.taxId || ''}
              onChange={(e) => {
                const next = { ...branding, taxId: e.target.value };
                onChange(next);
                saveCompanyBranding(next);
              }}
              placeholder="NTN-1234567-8"
              className="w-full px-2.5 py-1.5 border border-slate-200 dark:border-slate-700 rounded bg-white dark:bg-slate-900 font-mono"
            />
          </div>

          <div className="sm:col-span-3 flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 cursor-pointer hover:bg-slate-50">
                <ImagePlus className="w-3.5 h-3.5" />
                Upload &amp; Save Company Logo
                <input type="file" accept="image/*" onChange={handleLogoUpload} className="hidden" />
              </label>
              <button
                type="button"
                disabled={savingGlobal}
                onClick={handleSaveGlobally}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 font-medium hover:opacity-90 disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                {savingGlobal ? 'Saving...' : 'Save Logo & Header Across All Reports'}
              </button>
              {statusNote && (
                <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
                  <Check className="w-3.5 h-3.5" />
                  {statusNote}
                </span>
              )}
            </div>
            {companyProfile && (
              <button
                type="button"
                onClick={() => {
                  const synced = companyProfileToBranding(companyProfile);
                  onChange(synced);
                  saveCompanyBranding(synced);
                  setStatusNote('Synced from saved Company Profile.');
                  setTimeout(() => setStatusNote(null), 3000);
                }}
                className="inline-flex items-center gap-1 text-xs text-slate-600 hover:text-slate-900 dark:text-slate-400"
              >
                <RefreshCw className="w-3 h-3" />
                Sync Saved Profile
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

/* ============================================================================
   1. MODERN CORPORATE SERVICE INVOICE REPORT (SINGLE OR BULK A4 PRINT)
   ============================================================================ */
export const ServiceInvoicePrintModal: React.FC<{
  invoices: Invoice[];
  customers: Customer[];
  projects?: Project[];
  bankAccounts?: CompanyBankAccount[];
  companyProfile?: CompanyProfile | null;
  initialLayout?: InvoicePrintLayout;
  onClose: () => void;
}> = ({
  invoices,
  customers,
  projects = [],
  bankAccounts = [],
  companyProfile,
  initialLayout,
  onClose,
}) => {
  const [branding, setBranding] = useCompanyBranding(companyProfile);
  const [printLayout, setPrintLayout] = useState<InvoicePrintLayout>(() => {
    if (initialLayout) return initialLayout;
    try {
      const saved = localStorage.getItem('powercrm_invoice_print_layout');
      if (saved === 'letterpad' || saved === 'corporate') return saved;
    } catch {
      // ignore
    }
    return 'corporate';
  });
  const [topMarginIn, setTopMarginIn] = useState<string>('2.5');
  const [bottomMarginIn, setBottomMarginIn] = useState<string>('3');

  useEffect(() => {
    if (invoices.length > 0 && initialLayout) {
      setPrintLayout(initialLayout);
    }
  }, [invoices.length, initialLayout]);

  const handleLayoutChange = (next: InvoicePrintLayout) => {
    setPrintLayout(next);
    try {
      localStorage.setItem('powercrm_invoice_print_layout', next);
    } catch {
      // ignore
    }
  };

  if (invoices.length === 0) return null;

  const safeTopIn = Math.min(4.5, Math.max(0.2, Number.parseFloat(topMarginIn) || 2.5));
  const safeBottomIn = Math.min(4.5, Math.max(0.2, Number.parseFloat(bottomMarginIn) || 3));
  const isLetterpad = printLayout === 'letterpad';
  const printDateTimestamp = formatReceiptPrintDate(new Date());

  return (
    <div className="print-modal-root fixed inset-0 z-50 bg-slate-950/65 overflow-y-auto print:static print:bg-white print:overflow-visible">
      {isLetterpad && (
        <style>{`
          @media print {
            @page {
              size: A4 portrait;
              margin: ${safeTopIn}in 8mm ${safeBottomIn}in 8mm !important;
            }
          }
        `}</style>
      )}
      <BrandingToolbarPanel
        branding={branding}
        onChange={setBranding}
        companyProfile={companyProfile}
        printLayout={printLayout}
        onChangePrintLayout={handleLayoutChange}
        topMarginIn={topMarginIn}
        bottomMarginIn={bottomMarginIn}
        onChangeTopMarginIn={setTopMarginIn}
        onChangeBottomMarginIn={setBottomMarginIn}
        title={
          invoices.length === 1
            ? `${isLetterpad ? 'Letterpad Bill' : 'Service Invoice Report'} — ${invoices[0].invoiceNumber}`
            : `Bulk ${isLetterpad ? 'Letterpad' : 'Service Invoice'} Report (${invoices.length} Invoices)`
        }
        countLabel={
          isLetterpad
            ? `Letterpad print format (${safeTopIn}" top / ${safeBottomIn}" bottom margins, no header/footer, Bill No + Print Date).`
            : invoices.length > 1
              ? 'Modern corporate A4 layout — each invoice prints cleanly on a single page with Active Bank details.'
              : 'Modern corporate A4 invoice ready to print or save as PDF with Active Bank details.'
        }
        onSavePdf={() =>
          downloadServiceInvoicesPdf(invoices, {
            customers,
            projects,
            bankAccounts,
            branding,
            layoutMode: printLayout,
            topMarginIn: safeTopIn,
            bottomMarginIn: safeBottomIn,
          })
        }
        onClose={onClose}
      />

      <div
        id="print-document-root"
        className="py-8 px-4 flex flex-col items-center gap-8 print:p-0 print:gap-0 print:block"
      >
        {invoices.map((inv, pageIdx) => {
          const cust = customers.find((c) => c.id === inv.customerId);
          const linkedProject = inv.projectId
            ? projects.find((p) => p.id === inv.projectId)
            : undefined;
          const posted = isInvoicePosted(inv);
          const wordsUpper = numberToWords(inv.totalAmount);
          const isLast = pageIdx === invoices.length - 1;
          const printableBanks = resolvePrintableInvoiceBankAccounts(inv, bankAccounts);
          const statusColor = !posted
            ? 'text-amber-700'
            : inv.status === 'Paid'
            ? 'text-emerald-700'
            : inv.status === 'Overdue'
            ? 'text-red-700'
            : 'text-sky-700';

          const statusSummary = posted ? `${inv.status} · Posted to GL` : 'Draft · Un-Posted';
          const companyAddress = cleanAddressLines(branding);

          if (isLetterpad) {
            const hasEmpHours = inv.lineItems.some(
              (li) => li.lineType === 'employee_hours' || Boolean(li.employeeId)
            );
            const onlyEmpHours =
              inv.lineItems.length > 0 &&
              inv.lineItems.every(
                (li) => li.lineType === 'employee_hours' || Boolean(li.employeeId)
              );
            const totalEmpHours = inv.lineItems
              .filter((li) => li.lineType === 'employee_hours' || Boolean(li.employeeId))
              .reduce((s, li) => s + (Number(li.workingHours ?? li.qty) || 0), 0);

            return (
              <article
                key={inv.id}
                className={`print-invoice-sheet bg-white text-slate-900 w-full max-w-[210mm] shadow-xl print:shadow-none print:max-w-none print:w-full print:min-h-0 print:h-auto print:block print:overflow-visible ${
                  !isLast ? 'print-page-break' : ''
                }`}
              >
                {/* Visual Top Margin Guide on Screen Preview ONLY (@page enforces exact 2.5" on HP Printer) */}
                <div
                  style={{ height: `${safeTopIn}in` }}
                  className="print:hidden px-6 flex items-center justify-center border-b border-dashed border-indigo-300 bg-indigo-50/40 text-[11px] font-medium text-indigo-700 select-none"
                >
                  Pre-Printed Letterpad Header Zone — {safeTopIn}&quot; Top Margin (Blank on Print)
                </div>

                <div className="px-7 py-4 print:px-0 print:py-0 space-y-2.5 print:space-y-1.5">
                  {/* Compact Bill No & Print Date Strip (NO Company Header) */}
                  <div className="px-3 py-2 print:px-2.5 print:py-1.5 rounded border border-slate-300 bg-slate-50 flex items-center justify-between gap-4">
                    <div className="flex items-center gap-2.5">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                        Bill No:
                      </span>
                      <span className="font-mono text-base print:text-sm font-bold text-slate-900">
                        #{inv.invoiceNumber}
                      </span>
                      <span className={`text-[10.5px] font-semibold ${statusColor}`}>
                        · {posted ? inv.status : 'Draft'}
                      </span>
                    </div>
                    <div className="text-right text-[11px] print:text-[10px]">
                      <span className="text-slate-500 font-medium">Print Date: </span>
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        {printDateTimestamp}
                      </span>
                    </div>
                  </div>

                  {/* Compact Billed To & Dates Row */}
                  <section className="grid grid-cols-12 gap-4 py-1.5 print:py-1 border-b border-slate-200 text-[11px] print:text-[10px] leading-snug">
                    <div className="col-span-7 space-y-0.5">
                      <div className="text-[9.5px] font-semibold text-slate-400 uppercase tracking-wider">
                        Billed To
                      </div>
                      <div className="text-sm print:text-xs font-bold text-slate-900">
                        {inv.customerName}
                      </div>
                      <div className="text-slate-600">
                        {[
                          cust?.code ? `A/C: ${cust.code}` : '',
                          cust?.contactPerson ? `Attn: ${cust.contactPerson}` : '',
                          cust?.mobile || cust?.phone || '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                      {cust?.address && (
                        <div className="text-slate-500 truncate">{cust.address}</div>
                      )}
                    </div>

                    <div className="col-span-5 space-y-0.5">
                      <div className="flex items-center justify-between border-b border-slate-100 pb-0.5">
                        <span className="text-slate-500">Issue Date</span>
                        <span className="font-mono font-medium text-slate-900 tabular-nums">
                          {formatDmySlash(inv.issueDate)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between border-b border-slate-100 pb-0.5">
                        <span className="text-slate-500">Due Date</span>
                        <span className="font-mono font-semibold text-slate-900 tabular-nums">
                          {formatDmySlash(inv.dueDate)}
                        </span>
                      </div>
                      {linkedProject && (
                        <div className="flex items-center justify-between border-b border-slate-100 pb-0.5">
                          <span className="text-slate-500">Project</span>
                          <span className="font-medium text-slate-900 truncate max-w-[140px]">
                            {linkedProject.code} · {linkedProject.name}
                          </span>
                        </div>
                      )}
                      <div className="flex items-center justify-between">
                        <span className="text-slate-500">Currency</span>
                        <span className="font-mono font-semibold text-slate-900">PKR</span>
                      </div>
                    </div>
                  </section>

                  {/* Compact Line Items Table */}
                  <section>
                    <table className="w-full border-collapse text-[10.5px] print:text-[9.5px]">
                      <thead>
                        <tr className="bg-slate-50 border-y border-slate-200 font-semibold text-slate-600">
                          <th className="py-1.5 px-2 print:py-1 text-left w-8">#</th>
                          <th className="py-1.5 px-2 print:py-1 text-left">
                            {onlyEmpHours
                              ? 'Employee & Work Details'
                              : hasEmpHours
                              ? 'Service / Employee Details'
                              : 'Service Description'}
                          </th>
                          <th className="py-1.5 px-2 print:py-1 text-right w-20">
                            {onlyEmpHours ? 'Hours' : hasEmpHours ? 'Qty / Hrs' : 'Qty'}
                          </th>
                          <th className="py-1.5 px-2 print:py-1 text-right w-24">Rate</th>
                          <th className="py-1.5 px-2 print:py-1 text-right w-28">Amount (PKR)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {inv.lineItems.map((li, idx) => {
                          const isEmp = li.lineType === 'employee_hours' || Boolean(li.employeeId);
                          const hrs = Number(li.workingHours ?? li.qty) || 0;
                          const rateVal = Number(li.hourlyRate ?? li.unitPrice) || 0;
                          return (
                            <tr key={idx}>
                              <td className="py-1.5 px-2 print:py-0.5 font-mono text-slate-400 align-top tabular-nums">
                                {String(idx + 1).padStart(2, '0')}
                              </td>
                              <td className="py-1.5 px-2 print:py-0.5 align-top leading-tight">
                                {isEmp && li.employeeName && (
                                  <span className="font-bold text-slate-900 mr-1">
                                    {li.employeeName}
                                    {li.employeeCode ? ` (${li.employeeCode})` : ''}:
                                  </span>
                                )}
                                <span className="font-medium text-slate-900">{li.description}</span>
                                {li.taskDetails && (
                                  <div className="text-[9px] text-slate-500">{li.taskDetails}</div>
                                )}
                              </td>
                              <td className="py-1.5 px-2 print:py-0.5 text-right font-mono tabular-nums text-slate-700 align-top">
                                {isEmp ? `${hrs.toFixed(2)}h` : li.qty}
                              </td>
                              <td className="py-1.5 px-2 print:py-0.5 text-right font-mono tabular-nums text-slate-700 align-top">
                                {fmtAmount(rateVal)}
                              </td>
                              <td className="py-1.5 px-2 print:py-0.5 text-right font-mono tabular-nums font-semibold text-slate-900 align-top">
                                {fmtAmount(li.total)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                      {hasEmpHours && (
                        <tfoot>
                          <tr className="bg-slate-50/70 border-t border-slate-200 text-[9.5px] font-semibold text-slate-700">
                            <td className="py-1 px-2" />
                            <td className="py-1 px-2">Total Billed Hours</td>
                            <td className="py-1 px-2 text-right font-mono tabular-nums">
                              {totalEmpHours.toFixed(2)}h
                            </td>
                            <td className="py-1 px-2" />
                            <td className="py-1 px-2 text-right font-mono tabular-nums text-slate-900">
                              PKR {fmtAmount(
                                inv.lineItems
                                  .filter((li) => li.lineType === 'employee_hours' || Boolean(li.employeeId))
                                  .reduce((s, li) => s + (li.total || 0), 0)
                              )}
                            </td>
                          </tr>
                        </tfoot>
                      )}
                    </table>
                  </section>

                  {/* Compact Summary & Amount in Words */}
                  <section className="grid grid-cols-12 gap-4 pt-1.5 border-t border-slate-200 text-[10px] print:text-[9.5px]">
                    <div className="col-span-7 space-y-1">
                      <div className="p-2 print:p-1.5 bg-slate-50 border border-slate-200 rounded">
                        <div className="text-[8.5px] font-semibold text-slate-500 uppercase tracking-wider">
                          Total Amount in Words
                        </div>
                        <div className="font-medium text-slate-900 leading-tight mt-0.5">
                          Pakistani Rupees {wordsUpper} Only
                        </div>
                      </div>
                      {inv.notes && (
                        <div className="text-[9.5px] text-slate-600 leading-tight">
                          <span className="font-semibold text-slate-700">Remarks: </span>
                          {inv.notes}
                        </div>
                      )}
                    </div>

                    <div className="col-span-5 space-y-0.5">
                      <div className="flex items-center justify-between">
                        <span className="text-slate-500">Current Subtotal</span>
                        <span className="font-mono tabular-nums text-slate-900">
                          PKR {fmtAmount(inv.subtotal)}
                        </span>
                      </div>
                      {inv.discountAmount > 0 && (
                        <div className="flex items-center justify-between">
                          <span className="text-slate-500">Discount</span>
                          <span className="font-mono tabular-nums text-emerald-700">
                            -PKR {fmtAmount(inv.discountAmount)}
                          </span>
                        </div>
                      )}
                      {(inv.taxAmount || 0) > 0 && (
                        <div className="flex items-center justify-between">
                          <span className="text-slate-500">Tax</span>
                          <span className="font-mono tabular-nums text-slate-900">
                            +PKR {fmtAmount(inv.taxAmount || 0)}
                          </span>
                        </div>
                      )}
                      {inv.includePreviousBalance && inv.previousBalanceAmount > 0 && (
                        <div className="flex items-center justify-between">
                          <span className="text-slate-500">Previous Balance C/F</span>
                          <span className="font-mono tabular-nums text-amber-700">
                            +PKR {fmtAmount(inv.previousBalanceAmount)}
                          </span>
                        </div>
                      )}
                      <div className="flex items-center justify-between pt-0.5 border-t border-slate-200 font-semibold">
                        <span className="text-slate-800">Total Invoice</span>
                        <span className="font-mono tabular-nums text-slate-900">
                          PKR {fmtAmount(inv.totalAmount)}
                        </span>
                      </div>
                      {inv.paidAmount > 0 && (
                        <div className="flex items-center justify-between">
                          <span className="text-slate-500">Paid to Date</span>
                          <span className="font-mono tabular-nums text-emerald-700">
                            -PKR {fmtAmount(inv.paidAmount)}
                          </span>
                        </div>
                      )}
                      <div className="mt-1 px-2.5 py-1.5 rounded bg-slate-900 text-white flex items-center justify-between">
                        <span className="text-[9px] uppercase tracking-wider text-slate-300 font-semibold">
                          Net Balance Due
                        </span>
                        <span className="font-mono text-xs font-bold tabular-nums">
                          PKR {fmtAmount(inv.balanceDue)}
                        </span>
                      </div>
                    </div>
                  </section>

                  {/* Compact Two Active Bank Accounts */}
                  {printableBanks.length > 0 && (
                    <section className="pt-1.5 border-t border-slate-200">
                      <div className="text-[8.5px] font-semibold text-slate-500 uppercase tracking-wider mb-1">
                        Bank Account Details for Payment ({printableBanks.length}{' '}
                        {printableBanks.length === 1 ? 'Active Account' : 'Active Accounts'})
                      </div>
                      <div
                        className={`grid gap-2 ${
                          printableBanks.length >= 2 ? 'grid-cols-2' : 'grid-cols-1'
                        }`}
                      >
                        {printableBanks.map((ba, baIdx) => (
                          <div
                            key={`${ba.id}_${baIdx}`}
                            className="px-2 py-1.5 rounded border border-slate-200 bg-slate-50/80 text-[9.5px] leading-tight"
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="font-bold text-slate-900 truncate">{ba.bankName}</span>
                              <span className="font-mono text-[8px] font-semibold text-slate-500 shrink-0">
                                OPTION {baIdx + 1}
                              </span>
                            </div>
                            <div className="text-slate-700 truncate">Title: {ba.accountTitle}</div>
                            <div className="font-mono font-bold text-slate-900 tabular-nums">
                              A/C: {ba.accountNumber}
                            </div>
                            {ba.iban && (
                              <div className="font-mono text-[8.5px] text-slate-500 truncate">
                                IBAN: {ba.iban}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </section>
                  )}
                </div>

                {/* Visual Bottom Margin Guide on Screen Preview ONLY (@page enforces exact 3.0" on HP Printer) */}
                <div
                  style={{ height: `${safeBottomIn}in` }}
                  className="print:hidden px-6 flex items-center justify-center border-t border-dashed border-indigo-300 bg-indigo-50/40 text-[11px] font-medium text-indigo-700 select-none"
                >
                  Pre-Printed Letterpad Footer Zone — {safeBottomIn}&quot; Bottom Margin (Blank on Print)
                </div>
              </article>
            );
          }

          return (
            <article
              key={inv.id}
              className={`print-invoice-sheet bg-white text-slate-900 w-full max-w-[210mm] min-h-[250mm] shadow-xl print:shadow-none print:max-w-none print:w-full print:min-h-0 print:h-auto print:block print:overflow-visible flex flex-col justify-between overflow-hidden ${
                !isLast ? 'print-page-break' : ''
              }`}
            >
              {/* Top Corporate Brand Accent Line */}
              <div>
                <div className="h-1.5 print:h-1 bg-gradient-to-r from-slate-900 via-sky-600 to-sky-500" />

                <div className="px-9 pt-8 pb-6 sm:px-11 print:px-4 print:pt-2.5 print:pb-2">
                  {/* Letterhead Header Row */}
                  <header className="flex items-start justify-between gap-8 print:gap-4 pb-6 print:pb-2 border-b border-slate-200">
                    <div className="space-y-2.5 print:space-y-1 max-w-[58%]">
                      <PowersoftLogo branding={branding} />
                      <div className="text-[11px] print:text-[9.5px] leading-relaxed print:leading-snug text-slate-500 space-y-0.5 print:space-y-0 pt-1 print:pt-0.5">
                        <div className="font-semibold text-slate-800">{branding.companyName}</div>
                        {companyAddress && <div>{companyAddress}</div>}
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          {branding.phone && <span>Tel: {branding.phone}</span>}
                          {branding.email && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>{branding.email}</span>
                            </>
                          )}
                          {branding.website && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>{branding.website}</span>
                            </>
                          )}
                        </div>
                        {branding.taxId && (
                          <div className="font-mono text-[10.5px] print:text-[9px] text-slate-600">
                            Tax ID / NTN: {branding.taxId}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="text-right space-y-1.5 print:space-y-0.5 shrink-0">
                      <div className="text-[11px] print:text-[9.5px] font-semibold tracking-wider text-sky-600 uppercase">
                        Official Billing Statement
                      </div>
                      <h1 className="text-3xl print:text-xl font-bold tracking-tight text-slate-900 font-display print:leading-tight">
                        Service Invoice
                      </h1>
                      <div className="font-mono text-base print:text-sm font-semibold text-slate-800 pt-0.5 print:pt-0">
                        #{inv.invoiceNumber}
                      </div>
                      <div className={`text-xs print:text-[10.5px] font-semibold pt-0.5 print:pt-0 ${statusColor}`}>
                        {statusSummary}
                      </div>
                    </div>
                  </header>

                  {/* Two-Column Client & Invoice Metadata Grid */}
                  <section className="grid grid-cols-12 gap-8 print:gap-4 py-6 print:py-2 border-b border-slate-200 text-xs print:text-[10.5px]">
                    <div className="col-span-7 space-y-1.5 print:space-y-0.5">
                      <div className="text-[11px] print:text-[9.5px] font-semibold text-slate-400 uppercase tracking-wider">
                        Billed To
                      </div>
                      <div className="text-base print:text-sm font-bold text-slate-900 font-display">
                        {inv.customerName}
                      </div>
                      <div className="text-slate-600 space-y-0.5 leading-relaxed">
                        {cust?.code && (
                          <div className="font-mono text-[11px] text-slate-500">
                            Account Code: {cust.code}
                          </div>
                        )}
                        {cust?.contactPerson && <div>Attn: {cust.contactPerson}</div>}
                        {cust?.address && <div>{cust.address}</div>}
                        {(cust?.mobile || cust?.phone || cust?.email) && (
                          <div className="flex flex-wrap items-center gap-x-2">
                            {(cust.mobile || cust.phone) && (
                              <span>{cust.mobile || cust.phone}</span>
                            )}
                            {cust.email && (
                              <>
                                {(cust.mobile || cust.phone) && <span aria-hidden="true">·</span>}
                                <span>{cust.email}</span>
                              </>
                            )}
                          </div>
                        )}
                        {cust?.taxId && (
                          <div className="font-mono text-[11px] text-slate-500">
                            Client NTN / Tax ID: {cust.taxId}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="col-span-5">
                      <div className="text-[11px] print:text-[9.5px] font-semibold text-slate-400 uppercase tracking-wider mb-2 print:mb-1">
                        Invoice Details
                      </div>
                      <dl className="space-y-1.5 print:space-y-0.5">
                        <div className="flex items-center justify-between gap-4 py-1 print:py-0.5 border-b border-slate-100">
                          <dt className="text-slate-500">Issue Date</dt>
                          <dd className="font-mono font-medium text-slate-900 tabular-nums">
                            {formatDmySlash(inv.issueDate)}
                          </dd>
                        </div>
                        <div className="flex items-center justify-between gap-4 py-1 print:py-0.5 border-b border-slate-100">
                          <dt className="text-slate-500">Due Date</dt>
                          <dd className="font-mono font-medium text-slate-900 tabular-nums">
                            {formatDmySlash(inv.dueDate)}
                          </dd>
                        </div>
                        <div className="flex items-center justify-between gap-4 py-1 print:py-0.5 border-b border-slate-100">
                          <dt className="text-slate-500">Currency</dt>
                          <dd className="font-mono font-semibold text-slate-900">PKR</dd>
                        </div>
                        {linkedProject && (
                          <div className="flex items-center justify-between gap-4 py-1 print:py-0.5 border-b border-slate-100">
                            <dt className="text-slate-500">Project</dt>
                            <dd className="font-medium text-slate-900 text-right truncate max-w-[170px]">
                              {linkedProject.code} · {linkedProject.name}
                            </dd>
                          </div>
                        )}
                        <div className="flex items-center justify-between gap-4 py-1 print:py-0.5">
                          <dt className="text-slate-500">Balance Due</dt>
                          <dd className="font-mono font-bold text-slate-900 tabular-nums">
                            PKR {fmtAmount(inv.balanceDue)}
                          </dd>
                        </div>
                      </dl>
                    </div>
                  </section>

                  {/* Modern Line-Items Table */}
                  {(() => {
                    const hasEmpHours = inv.lineItems.some(
                      (li) => li.lineType === 'employee_hours' || Boolean(li.employeeId)
                    );
                    const onlyEmpHours =
                      inv.lineItems.length > 0 &&
                      inv.lineItems.every(
                        (li) => li.lineType === 'employee_hours' || Boolean(li.employeeId)
                      );
                    const totalEmpHours = inv.lineItems
                      .filter((li) => li.lineType === 'employee_hours' || Boolean(li.employeeId))
                      .reduce((s, li) => s + (Number(li.workingHours ?? li.qty) || 0), 0);

                    return (
                      <>
                        <section className="pt-6 print:pt-2">
                          <table className="w-full border-collapse text-xs print:text-[10.5px]">
                            <thead>
                              <tr className="bg-slate-50 border-y border-slate-200 text-[11px] print:text-[10px] font-semibold text-slate-600">
                                <th className="py-2.5 px-3 print:py-1 print:px-2 text-left w-10">#</th>
                                <th className="py-2.5 px-3 print:py-1 print:px-2 text-left">
                                  {onlyEmpHours
                                    ? 'Employee & Work Details'
                                    : hasEmpHours
                                    ? 'Service / Employee Details'
                                    : 'Service Description'}
                                </th>
                                <th className="py-2.5 px-3 print:py-1 print:px-2 text-right w-24">
                                  {onlyEmpHours
                                    ? 'Working Hours'
                                    : hasEmpHours
                                    ? 'Qty / Hours'
                                    : 'Qty'}
                                </th>
                                <th className="py-2.5 px-3 print:py-1 print:px-2 text-right w-32">
                                  {onlyEmpHours
                                    ? 'Hour Rate (PKR)'
                                    : hasEmpHours
                                    ? 'Rate (PKR)'
                                    : 'Unit Rate (PKR)'}
                                </th>
                                <th className="py-2.5 px-3 print:py-1 print:px-2 text-right w-36">
                                  {hasEmpHours ? 'Amount (PKR)' : 'Line Total (PKR)'}
                                </th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {inv.lineItems.map((li, idx) => {
                                const isEmp = li.lineType === 'employee_hours' || Boolean(li.employeeId);
                                const hrs = Number(li.workingHours ?? li.qty) || 0;
                                const rateVal = Number(li.hourlyRate ?? li.unitPrice) || 0;
                                return (
                                  <tr key={idx}>
                                    <td className="py-3 px-3 print:py-1 print:px-2 font-mono text-slate-400 align-top tabular-nums">
                                      {String(idx + 1).padStart(2, '0')}
                                    </td>
                                    <td className="py-3 px-3 print:py-1 print:px-2 align-top space-y-0.5">
                                      {isEmp && li.employeeName && (
                                        <div className="font-bold text-slate-900 leading-snug">
                                          {li.employeeName}
                                          {li.employeeCode ? (
                                            <span className="font-mono font-medium text-slate-500 ml-1.5">
                                              ({li.employeeCode})
                                            </span>
                                          ) : null}
                                          {(li.roleOnProject || li.employeeDesignation) && (
                                            <span className="font-medium text-sky-700 ml-1.5">
                                              · {li.roleOnProject || li.employeeDesignation}
                                            </span>
                                          )}
                                        </div>
                                      )}
                                      <div className={isEmp && li.employeeName ? 'text-slate-700 leading-snug' : 'font-medium text-slate-900 leading-snug'}>
                                        {li.description}
                                      </div>
                                      {li.taskDetails && (
                                        <div className="text-[11px] print:text-[9.5px] text-slate-600 leading-snug">
                                          Details: {li.taskDetails}
                                        </div>
                                      )}
                                      {isEmp && (li.periodFrom || li.periodTo) && (
                                        <div className="text-[10.5px] print:text-[9.5px] font-mono text-slate-500">
                                          Period: {li.periodFrom ? formatDmySlash(li.periodFrom) : '—'} to{' '}
                                          {li.periodTo ? formatDmySlash(li.periodTo) : '—'}
                                        </div>
                                      )}
                                      {!isEmp && li.serviceType && (
                                        <div className="text-[11px] print:text-[9.5px] text-slate-500">
                                          Service Type: {li.serviceType}
                                        </div>
                                      )}
                                    </td>
                                    <td className="py-3 px-3 print:py-1 print:px-2 text-right font-mono tabular-nums text-slate-700 align-top">
                                      {isEmp ? `${hrs.toFixed(2)} hrs` : li.qty}
                                    </td>
                                    <td className="py-3 px-3 print:py-1 print:px-2 text-right font-mono tabular-nums text-slate-700 align-top">
                                      {fmtAmount(rateVal)}
                                      {isEmp ? '/hr' : ''}
                                    </td>
                                    <td className="py-3 px-3 print:py-1 print:px-2 text-right font-mono tabular-nums font-semibold text-slate-900 align-top">
                                      {fmtAmount(li.total)}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                            {hasEmpHours && (
                              <tfoot>
                                <tr className="bg-slate-50/70 border-t border-slate-200 text-[11px] print:text-[10px] font-semibold text-slate-700">
                                  <td className="py-2 px-3 print:py-1 print:px-2" />
                                  <td className="py-2 px-3 print:py-1 print:px-2">Total Employee Working Hours Billed</td>
                                  <td className="py-2 px-3 print:py-1 print:px-2 text-right font-mono tabular-nums">
                                    {totalEmpHours.toFixed(2)} hrs
                                  </td>
                                  <td className="py-2 px-3 print:py-1 print:px-2" />
                                  <td className="py-2 px-3 print:py-1 print:px-2 text-right font-mono tabular-nums text-slate-900">
                                    PKR {fmtAmount(
                                      inv.lineItems
                                        .filter((li) => li.lineType === 'employee_hours' || Boolean(li.employeeId))
                                        .reduce((s, li) => s + (li.total || 0), 0)
                                    )}
                                  </td>
                                </tr>
                              </tfoot>
                            )}
                          </table>
                        </section>

                        {/* Asymmetric Bottom Summary & Legal Section */}
                        <section className="grid grid-cols-12 gap-8 print:gap-4 pt-6 mt-2 print:pt-2 print:mt-1 border-t border-slate-200">
                          {/* Left Column: Amount in Words, Notes, License & Terms */}
                          <div className="col-span-7 space-y-4 print:space-y-1.5 text-xs print:text-[10.5px]">
                            <div className="p-3.5 print:p-2 bg-slate-50 border border-slate-200 rounded-md">
                              <div className="text-[10.5px] print:text-[9px] font-semibold text-slate-500 uppercase tracking-wider">
                                Total Amount in Words
                              </div>
                              <div className="font-medium text-slate-900 mt-1 print:mt-0.5 print:leading-snug">
                                Pakistani Rupees {wordsUpper} Only
                              </div>
                            </div>

                            {inv.notes && (
                              <div className="space-y-1 print:space-y-0.5">
                                <div className="text-[11px] print:text-[9.5px] font-semibold text-slate-500 uppercase tracking-wider">
                                  Remittance &amp; Remarks
                                </div>
                                <p className="text-slate-700 leading-relaxed print:leading-snug">{inv.notes}</p>
                              </div>
                            )}

                            {inv.agreementDescription && (
                              <div className="space-y-1 print:space-y-0.5 pt-2 print:pt-1 border-t border-slate-100">
                                <div className="text-[11px] print:text-[9.5px] font-semibold text-slate-700">
                                  Application License Agreement
                                </div>
                                <p className="text-[11px] print:text-[9.5px] text-slate-600 whitespace-pre-line leading-relaxed print:leading-snug">
                                  {inv.agreementDescription}
                                </p>
                              </div>
                            )}

                            {inv.termsAndConditions && (
                              <div className="space-y-1 print:space-y-0.5 pt-2 print:pt-1 border-t border-slate-100">
                                <div className="text-[11px] print:text-[9.5px] font-semibold text-slate-700">
                                  Terms &amp; Conditions
                                </div>
                                <p className="text-[11px] print:text-[9.5px] text-slate-600 whitespace-pre-line leading-relaxed print:leading-snug">
                                  {inv.termsAndConditions}
                                </p>
                              </div>
                            )}
                          </div>

                          {/* Right Column: Financial Summary Stack */}
                          <div className="col-span-5 space-y-2 print:space-y-0.5 text-xs print:text-[10.5px]">
                            {hasEmpHours && (
                              <div className="flex items-center justify-between py-1">
                                <span className="text-slate-500">Total Billed Hours</span>
                                <span className="font-mono tabular-nums font-medium text-slate-900">
                                  {totalEmpHours.toFixed(2)} hrs
                                </span>
                              </div>
                            )}
                            <div className="flex items-center justify-between py-1 print:py-0.5">
                              <span className="text-slate-500">Current Charges Subtotal</span>
                              <span className="font-mono tabular-nums font-medium text-slate-900">
                                PKR {fmtAmount(inv.subtotal)}
                              </span>
                            </div>

                      {inv.discountAmount > 0 && (
                        <div className="flex items-center justify-between py-1 print:py-0.5">
                          <span className="text-slate-500">
                            Discount
                            {inv.discountType === 'Percentage' ? ` (${inv.discountValue}%)` : ''}
                          </span>
                          <span className="font-mono tabular-nums text-emerald-700">
                            -PKR {fmtAmount(inv.discountAmount)}
                          </span>
                        </div>
                      )}

                      {(inv.taxAmount || 0) > 0 && (
                        <div className="flex items-center justify-between py-1 print:py-0.5">
                          <span className="text-slate-500">
                            Tax {inv.taxRate ? `(${inv.taxRate}%)` : ''}
                          </span>
                          <span className="font-mono tabular-nums text-slate-900">
                            +PKR {fmtAmount(inv.taxAmount || 0)}
                          </span>
                        </div>
                      )}

                      {inv.includePreviousBalance && inv.previousBalanceAmount > 0 && (
                        <div className="flex items-center justify-between py-1 print:py-0.5">
                          <span className="text-slate-500">Previous Balance Carried Forward</span>
                          <span className="font-mono tabular-nums text-amber-700">
                            +PKR {fmtAmount(inv.previousBalanceAmount)}
                          </span>
                        </div>
                      )}

                      <div className="flex items-center justify-between pt-2.5 mt-1 print:pt-1.5 print:mt-0.5 border-t border-slate-200 text-sm print:text-xs font-semibold">
                        <span className="text-slate-800">Total Invoice</span>
                        <span className="font-mono tabular-nums text-slate-900">
                          PKR {fmtAmount(inv.totalAmount)}
                        </span>
                      </div>

                      {inv.paidAmount > 0 && (
                        <div className="flex items-center justify-between py-1 print:py-0.5">
                          <span className="text-slate-500">Less: Paid to Date</span>
                          <span className="font-mono tabular-nums text-emerald-700 font-medium">
                            -PKR {fmtAmount(inv.paidAmount)}
                          </span>
                        </div>
                      )}

                      <div className="mt-3 p-3.5 print:mt-1.5 print:p-2 rounded-lg bg-slate-900 text-white flex items-center justify-between gap-3">
                        <div>
                          <div className="text-[10px] print:text-[8.5px] uppercase tracking-wider text-slate-300">
                            Net Balance Due
                          </div>
                          <div className="text-xs print:text-[10px] text-slate-300">Payable in PKR</div>
                        </div>
                        <div className="text-base print:text-sm font-bold font-mono tabular-nums">
                          PKR {fmtAmount(inv.balanceDue)}
                        </div>
                      </div>
                    </div>
                  </section>
                      </>
                    );
                  })()}

                  {/* Active Bank Account Details for Customer Payment */}
                  {printableBanks.length > 0 && (
                    <section className="pt-4 print:pt-2 border-t border-slate-200">
                      <div className="text-[10.5px] print:text-[9px] font-semibold text-slate-500 uppercase tracking-wider mb-2 print:mb-1">
                        Bank Account Details for Payment ({printableBanks.length}{' '}
                        {printableBanks.length === 1 ? 'Active Account' : 'Active Accounts'})
                      </div>
                      <div
                        className={`grid gap-3 print:gap-2 ${
                          printableBanks.length >= 2 ? 'grid-cols-2' : 'grid-cols-1'
                        }`}
                      >
                        {printableBanks.map((ba, baIdx) => (
                          <div
                            key={`${ba.id}_${baIdx}`}
                            className="p-3.5 print:p-2 rounded-md border border-slate-200 bg-slate-50/80 text-xs print:text-[10px] print:leading-tight space-y-0.5 print:space-y-0"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-bold text-slate-900">{ba.bankName}</span>
                              <span className="font-mono text-[10px] print:text-[8.5px] font-semibold text-slate-500 uppercase">
                                Option {baIdx + 1}
                              </span>
                            </div>
                            <div className="text-slate-600">
                              Account Name:{' '}
                              <span className="font-semibold text-slate-900">{ba.accountTitle}</span>
                            </div>
                            <div className="text-slate-600">
                              Bank Account No:{' '}
                              <span className="font-mono font-bold text-slate-900 tabular-nums">
                                {ba.accountNumber}
                              </span>
                            </div>
                            {ba.iban && (
                              <div className="text-[11px] print:text-[9.5px] text-slate-500 font-mono tabular-nums">
                                IBAN: {ba.iban}
                              </div>
                            )}
                            {ba.branchName && (
                              <div className="text-[11px] print:text-[9.5px] text-slate-500">
                                Branch: {ba.branchName}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </section>
                  )}
                </div>
              </div>

              {/* Corporate Document Footer */}
              <footer className="print-invoice-footer px-9 py-6 sm:px-11 print:px-4 print:py-2 border-t border-slate-200 bg-slate-50/70 flex flex-wrap print:flex-nowrap items-end justify-between gap-6 print:gap-4 text-[11px] print:text-[9.5px] text-slate-500">
                <div className="space-y-1 print:space-y-0.5 max-w-md print:flex-1 print:min-w-0">
                  <div className="font-semibold text-slate-700">
                    Thank you for your continued business with {branding.companyName}.
                  </div>
                  <div>
                    This is a system-generated service invoice and is valid without a physical
                    signature or seal.
                  </div>
                </div>
                <div className="text-right min-w-[180px] print:min-w-[145px] shrink-0">
                  <div className="pt-6 print:pt-3 border-b border-slate-300 mb-1 print:mb-0.5" />
                  <div className="font-semibold text-slate-800">
                    For {branding.companyName}
                  </div>
                  <div className="text-[10px] print:text-[8.5px] text-slate-400">Authorized Billing Desk</div>
                </div>
              </footer>
            </article>
          );
        })}
      </div>
    </div>
  );
};

/* ============================================================================
   2. MODERN CORPORATE CASH RECEIPT REPORT (SINGLE OR BULK A4 PRINT)
   ============================================================================ */
export interface PrintableReceiptItem {
  voucherNo: string;
  referenceNo?: string;
  date: string;
  customerIdCode: string;
  receivedFrom: string;
  address?: string;
  cityPhone?: string;
  narration: string;
  amount: number;
  depositAccountName?: string;
  paymentMode?: string;
}

export const CashReceiptPrintModal: React.FC<{
  receipts: PrintableReceiptItem[];
  accounts: Account[];
  companyProfile?: CompanyProfile | null;
  onClose: () => void;
}> = ({ receipts, accounts, companyProfile, onClose }) => {
  const [branding, setBranding] = useCompanyBranding(companyProfile);

  if (receipts.length === 0) return null;

  const printTimestamp = formatReceiptPrintDate(new Date());

  return (
    <div className="print-modal-root fixed inset-0 z-50 bg-slate-950/65 overflow-y-auto print:static print:bg-white print:overflow-visible">
      <BrandingToolbarPanel
        branding={branding}
        onChange={setBranding}
        companyProfile={companyProfile}
        title={
          receipts.length === 1
            ? `Cash Receipt Report — ${receipts[0].voucherNo}`
            : `Cash Receipt Report (${receipts.length} Vouchers)`
        }
        countLabel="Modern corporate payment receipt formatted for A4 print and PDF export."
        onSavePdf={() =>
          downloadCashReceiptsPdf(receipts, {
            accounts,
            branding,
          })
        }
        onClose={onClose}
      />

      <div
        id="print-document-root"
        className="py-8 px-4 flex flex-col items-center gap-8 print:p-0 print:gap-0 print:block"
      >
        {receipts.map((rcpt, idx) => {
          const matchedAcc = accounts.find(
            (a) => a.code === rcpt.customerIdCode || a.name === rcpt.receivedFrom
          );
          const resolvedAddress = rcpt.address || matchedAcc?.address || '—';
          const resolvedCityPhone =
            rcpt.cityPhone ||
            [matchedAcc?.mobile, matchedAcc?.phone].filter(Boolean).join(' · ') ||
            '—';
          const amountWords = numberToWords(rcpt.amount);
          const isLast = idx === receipts.length - 1;
          const companyAddress = cleanAddressLines(branding);

          return (
            <article
              key={`${rcpt.voucherNo}_${idx}`}
              className={`print-invoice-sheet bg-white text-slate-900 w-full max-w-[210mm] shadow-xl print:shadow-none print:max-w-none print:w-full print:min-h-0 print:h-auto print:block print:overflow-visible overflow-hidden border border-slate-200 print:border-0 ${
                !isLast ? 'print-page-break' : ''
              }`}
            >
              {/* Top Corporate Brand Accent Line */}
              <div className="h-1.5 bg-gradient-to-r from-slate-900 via-emerald-600 to-sky-600" />

              <div className="px-9 py-8 sm:px-11 print:px-5 print:py-4 space-y-6 print:space-y-3">
                {/* Corporate Header */}
                <header className="flex items-start justify-between gap-8 pb-5 border-b border-slate-200">
                  <div className="space-y-2 max-w-[58%]">
                    <PowersoftLogo branding={branding} compact />
                    <div className="text-[11px] leading-relaxed text-slate-500 space-y-0.5 pt-1">
                      <div className="font-semibold text-slate-800">{branding.companyName}</div>
                      {companyAddress && <div>{companyAddress}</div>}
                      <div className="flex flex-wrap items-center gap-x-2">
                        {branding.phone && <span>Tel: {branding.phone}</span>}
                        {branding.email && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{branding.email}</span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="text-right space-y-1 shrink-0">
                    <div className="text-[11px] font-semibold tracking-wider text-emerald-700 uppercase">
                      Official Payment Acknowledgment
                    </div>
                    <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 font-display">
                      Cash Receipt
                    </h1>
                    <div className="font-mono text-sm font-semibold text-slate-800 pt-0.5">
                      Voucher #{rcpt.voucherNo}
                    </div>
                    <div className="text-xs font-semibold text-emerald-700">
                      Received · Posted to General Ledger
                    </div>
                  </div>
                </header>

                {/* Two-Column Payer & Voucher Metadata */}
                <section className="grid grid-cols-12 gap-8 pb-5 border-b border-slate-200 text-xs">
                  <div className="col-span-7 space-y-1.5">
                    <div className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                      Received With Thanks From
                    </div>
                    <div className="text-base font-bold text-slate-900 font-display">
                      {rcpt.receivedFrom}
                    </div>
                    <div className="text-slate-600 space-y-0.5 leading-relaxed">
                      <div className="font-mono text-[11px] text-slate-500">
                        Account ID: {rcpt.customerIdCode || '—'}
                      </div>
                      <div>Address: {resolvedAddress}</div>
                      <div>Contact: {resolvedCityPhone}</div>
                    </div>
                  </div>

                  <div className="col-span-5">
                    <div className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-2">
                      Voucher Summary
                    </div>
                    <dl className="space-y-1.5">
                      <div className="flex items-center justify-between gap-4 py-1 border-b border-slate-100">
                        <dt className="text-slate-500">Receipt Date</dt>
                        <dd className="font-mono font-medium text-slate-900 tabular-nums">
                          {formatDmySlash(rcpt.date)}
                        </dd>
                      </div>
                      <div className="flex items-center justify-between gap-4 py-1 border-b border-slate-100">
                        <dt className="text-slate-500">Voucher No.</dt>
                        <dd className="font-mono font-semibold text-slate-900">{rcpt.voucherNo}</dd>
                      </div>
                      <div className="flex items-center justify-between gap-4 py-1 border-b border-slate-100">
                        <dt className="text-slate-500">Reference No.</dt>
                        <dd className="font-mono text-slate-800">{rcpt.referenceNo || 'N/A'}</dd>
                      </div>
                      <div className="flex items-center justify-between gap-4 py-1 border-b border-slate-100">
                        <dt className="text-slate-500">Payment Mode</dt>
                        <dd className="font-medium text-slate-900">{rcpt.paymentMode || 'Cash'}</dd>
                      </div>
                      {rcpt.depositAccountName && (
                        <div className="flex items-center justify-between gap-4 py-1">
                          <dt className="text-slate-500">Deposited Account</dt>
                          <dd className="font-medium text-slate-900 text-right truncate max-w-[165px]">
                            {rcpt.depositAccountName}
                          </dd>
                        </div>
                      )}
                    </dl>
                  </div>
                </section>

                {/* Transaction Breakdown Table */}
                <section>
                  <table className="w-full border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-y border-slate-200 text-[11px] font-semibold text-slate-600">
                        <th className="py-2.5 px-3 text-left w-36">Account ID</th>
                        <th className="py-2.5 px-3 text-left">Particulars / Narration</th>
                        <th className="py-2.5 px-3 text-right w-40">Amount (PKR)</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr className="border-b border-slate-200">
                        <td className="py-4 px-3 font-mono text-slate-700 align-top">
                          {rcpt.customerIdCode || '—'}
                        </td>
                        <td className="py-4 px-3 text-slate-900 align-top leading-relaxed">
                          <div className="font-medium">{rcpt.narration}</div>
                          <div className="text-[11px] text-slate-500 mt-1">
                            Credited to {rcpt.receivedFrom}
                          </div>
                        </td>
                        <td className="py-4 px-3 text-right font-mono tabular-nums font-semibold text-slate-900 align-top text-sm">
                          {fmtAmount(rcpt.amount)}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </section>

                {/* Amount in Words + High-Contrast Total Received */}
                <section className="grid grid-cols-12 gap-6 items-center">
                  <div className="col-span-7 p-3.5 bg-slate-50 border border-slate-200 rounded-md text-xs">
                    <div className="text-[10.5px] font-semibold text-slate-500 uppercase tracking-wider">
                      Amount Received in Words
                    </div>
                    <div className="font-medium text-slate-900 mt-1">
                      Pakistani Rupees {amountWords} Only
                    </div>
                  </div>

                  <div className="col-span-5 p-4 rounded-lg bg-slate-900 text-white flex items-center justify-between gap-3">
                    <div>
                      <div className="text-[10px] uppercase tracking-wider text-slate-300">
                        Total Received
                      </div>
                      <div className="text-xs text-slate-300">Pakistani Rupees</div>
                    </div>
                    <div className="text-lg font-bold font-mono tabular-nums">
                      PKR {fmtAmount(rcpt.amount)}
                    </div>
                  </div>
                </section>

                {/* Corporate Signatures & Print Timestamp Footer */}
                <footer className="print-invoice-footer pt-6 print:pt-3 border-t border-slate-200 flex flex-wrap print:flex-nowrap items-end justify-between gap-8 print:gap-4 text-[11px] print:text-[9.5px] text-slate-500">
                  <div className="space-y-1">
                    <div>
                      <span className="font-medium text-slate-700">Printed On: </span>
                      <span className="font-mono tabular-nums">{printTimestamp}</span>
                    </div>
                    <div>
                      Official receipt generated via {branding.companyName} Financial Ledger.
                    </div>
                  </div>

                  <div className="flex items-end gap-8 print:gap-5 shrink-0">
                    <div className="w-40 print:w-32 text-center">
                      <div className="pt-8 print:pt-5 border-b border-slate-300 mb-1.5" />
                      <div className="font-medium text-slate-700">Received By / Cashier</div>
                    </div>
                    <div className="w-44 print:w-36 text-center">
                      <div className="pt-8 print:pt-5 border-b border-slate-300 mb-1.5" />
                      <div className="font-semibold text-slate-800">Authorized Signature</div>
                    </div>
                  </div>
                </footer>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
};
