import { jsPDF } from 'jspdf';
import {
  Account,
  Agreement,
  CompanyBankAccount,
  CompanyProfile,
  Customer,
  Invoice,
  InvoiceBankAccountInfo,
  isInvoicePosted,
  Project,
  Proposal,
  ProposalRevisionSnapshot,
} from '../types/cms';

export type InvoicePrintLayout = 'corporate' | 'letterpad';

export interface PdfCompanyBranding {
  companyName: string;
  tagline: string;
  addressLine1: string;
  addressLine2: string;
  addressLine3: string;
  phone: string;
  email?: string;
  website?: string;
  taxId?: string;
  logoDataUrl?: string;
}

export interface PdfReceiptItem {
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

const DEFAULT_LOGO_PATH = '/assets/aistudio/PS360_f1054ca6.png';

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
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function threeDigitsToWords(n: number): string {
  const parts: string[] = [];
  const hundreds = Math.floor(n / 100);
  const rem = n % 100;
  if (hundreds > 0) parts.push(`${ONES[hundreds]} Hundred`);
  if (rem > 0) {
    if (rem < 20) parts.push(ONES[rem]);
    else {
      const t = Math.floor(rem / 10);
      const o = rem % 10;
      parts.push(o > 0 ? `${TENS[t]}-${ONES[o]}` : TENS[t]);
    }
  }
  return parts.join(' ');
}

function pdfNumberToWords(num: number): string {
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
  if (paisa > 0) result += ` and ${threeDigitsToWords(paisa)} Paisa`;
  return result;
}

function pdfFormatDate(isoDate: string): string {
  const parts = (isoDate || '').split('-');
  if (parts.length !== 3) return isoDate || '—';
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const monthIdx = Number(parts[1]) - 1;
  if (monthIdx >= 0 && monthIdx < 12) {
    return `${parts[2]} ${months[monthIdx]} ${parts[0]}`;
  }
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

function pdfFormatPrintDateTime(dt = new Date()): string {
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

function pdfFmtAmount(n: number): string {
  return (Number(n) || 0).toLocaleString('en-PK', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function cleanCompanyAddress(branding: PdfCompanyBranding): string {
  return [branding.addressLine1, branding.addressLine2, branding.addressLine3]
    .map((s) => (s || '').trim())
    .filter(Boolean)
    .join(' ');
}

/**
 * Resolves the payment bank accounts that should print on an invoice.
 * Ensures at least 2 Active bank accounts (when 2+ Active banks exist) print
 * on December 2026 invoices and any invoice missing a full active pair.
 */
export function resolvePrintableInvoiceBankAccounts(
  inv: {
    issueDate?: string;
    showBankAccounts?: boolean;
    paymentBankAccounts?: InvoiceBankAccountInfo[];
  },
  bankAccounts: CompanyBankAccount[] = []
): InvoiceBankAccountInfo[] {
  const activeMaster = bankAccounts
    .filter((b) => b.status === 'Active')
    .sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
  const masterMap = new Map(bankAccounts.map((b) => [b.id, b]));
  const stored = Array.isArray(inv.paymentBankAccounts) ? inv.paymentBankAccounts : [];
  const isDecInvoice = Boolean(inv.issueDate && inv.issueDate.trim().startsWith('2026-12'));

  if (!isDecInvoice && inv.showBankAccounts === false && stored.length > 0) {
    return [];
  }

  const resolved: InvoiceBankAccountInfo[] = [];
  const seenIds = new Set<string>();
  const seenAccountNumbers = new Set<string>();

  const pushBank = (ba: InvoiceBankAccountInfo) => {
    const numKey = (ba.accountNumber || '').trim().toLowerCase();
    if (ba.id && seenIds.has(ba.id)) return;
    if (numKey && seenAccountNumbers.has(numKey)) return;
    if (ba.id) seenIds.add(ba.id);
    if (numKey) seenAccountNumbers.add(numKey);
    resolved.push(ba);
  };

  for (const snap of stored) {
    const master = masterMap.get(snap.id);
    if (master) {
      if (master.status === 'Active') {
        pushBank({
          id: master.id,
          bankName: master.bankName,
          accountTitle: master.accountTitle,
          accountNumber: master.accountNumber,
          iban: master.iban,
          branchName: master.branchName,
        });
      }
    } else if (activeMaster.length === 0) {
      pushBank(snap);
    }
  }

  // Top up to at least 2 Active bank accounts when available (e.g. Dec 2026 invoices or 1-bank drafts)
  const minimumTarget = Math.min(2, activeMaster.length);
  if (resolved.length < minimumTarget) {
    for (const b of activeMaster) {
      if (resolved.length >= minimumTarget) break;
      pushBank({
        id: b.id,
        bankName: b.bankName,
        accountTitle: b.accountTitle,
        accountNumber: b.accountNumber,
        iban: b.iban,
        branchName: b.branchName,
      });
    }
  }

  return resolved.slice(0, 4);
}

/**
 * Triggers the native browser/OS print dialog directly without hijacking
 * into an automatic PDF file download.
 */
export function triggerBrowserPrint(): boolean {
  if (typeof window === 'undefined' || typeof window.print !== 'function') {
    return false;
  }
  try {
    window.print();
    return true;
  } catch {
    return false;
  }
}

async function rasterizeLogo(
  logoSrcInput?: string
): Promise<{ dataUrl: string; widthMm: number; heightMm: number } | null> {
  if (typeof document === 'undefined') return null;
  const src = logoSrcInput || DEFAULT_LOGO_PATH;
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const natW = img.naturalWidth || 330;
        const natH = img.naturalHeight || 68;
        const canvas = document.createElement('canvas');
        canvas.width = natW * 2;
        canvas.height = natH * 2;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const targetHeightMm = 12;
        const targetWidthMm = Math.min(58, (natW / natH) * targetHeightMm);
        resolve({
          dataUrl: canvas.toDataURL('image/png'),
          widthMm: targetWidthMm,
          heightMm: targetHeightMm,
        });
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function drawCompanyHeader(
  pdf: jsPDF,
  branding: PdfCompanyBranding,
  logo: { dataUrl: string; widthMm: number; heightMm: number } | null,
  rightEyebrow: string,
  rightTitle: string,
  rightRef: string,
  rightStatus: string,
  accentRgb: [number, number, number] = [2, 132, 199]
): number {
  const pageWidth = pdf.internal.pageSize.getWidth();
  const marginX = 14;

  // Top accent bar
  pdf.setFillColor(15, 23, 42);
  pdf.rect(0, 0, pageWidth * 0.45, 2.2, 'F');
  pdf.setFillColor(accentRgb[0], accentRgb[1], accentRgb[2]);
  pdf.rect(pageWidth * 0.45, 0, pageWidth * 0.55, 2.2, 'F');

  let leftY = 10;
  if (logo) {
    pdf.addImage(logo.dataUrl, 'PNG', marginX, leftY, logo.widthMm, logo.heightMm);
    leftY += logo.heightMm + 3;
  } else {
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(14);
    pdf.setTextColor(15, 23, 42);
    pdf.text(branding.companyName || 'POWERSOFT360', marginX, leftY + 5);
    leftY += 8;
  }

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8.5);
  pdf.setTextColor(30, 41, 59);
  pdf.text(branding.companyName || 'POWERSOFT360', marginX, leftY);
  leftY += 3.8;

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(7.8);
  pdf.setTextColor(100, 116, 139);
  const addr = cleanCompanyAddress(branding);
  if (addr) {
    const addrLines = pdf.splitTextToSize(addr, 100);
    for (const line of addrLines) {
      pdf.text(line, marginX, leftY);
      leftY += 3.5;
    }
  }
  const contactStr = [
    branding.phone ? `Tel: ${branding.phone}` : '',
    branding.email || '',
    branding.website || '',
  ]
    .filter(Boolean)
    .join('  ·  ');
  if (contactStr) {
    const cLines = pdf.splitTextToSize(contactStr, 105);
    for (const line of cLines) {
      pdf.text(line, marginX, leftY);
      leftY += 3.5;
    }
  }
  if (branding.taxId) {
    pdf.setFont('courier', 'normal');
    pdf.setFontSize(7.5);
    pdf.text(`Tax ID / NTN: ${branding.taxId}`, marginX, leftY);
    leftY += 3.5;
  }

  // Right title block
  const rightX = pageWidth - marginX;
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(7.5);
  pdf.setTextColor(accentRgb[0], accentRgb[1], accentRgb[2]);
  pdf.text(rightEyebrow.toUpperCase(), rightX, 13, { align: 'right' });

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(18);
  pdf.setTextColor(15, 23, 42);
  pdf.text(rightTitle, rightX, 20.5, { align: 'right' });

  pdf.setFont('courier', 'bold');
  pdf.setFontSize(10);
  pdf.setTextColor(30, 41, 59);
  pdf.text(rightRef, rightX, 26, { align: 'right' });

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8);
  pdf.setTextColor(accentRgb[0], accentRgb[1], accentRgb[2]);
  pdf.text(rightStatus, rightX, 30.5, { align: 'right' });

  const dividerY = Math.max(leftY + 2, 34.5);
  pdf.setDrawColor(226, 232, 240);
  pdf.setLineWidth(0.35);
  pdf.line(marginX, dividerY, pageWidth - marginX, dividerY);
  return dividerY + 5;
}

export async function downloadServiceInvoicesPdf(
  invoices: Invoice[],
  opts: {
    customers: Customer[];
    projects?: Project[];
    bankAccounts?: CompanyBankAccount[];
    branding: PdfCompanyBranding;
    layoutMode?: InvoicePrintLayout;
    topMarginIn?: number;
    bottomMarginIn?: number;
  }
): Promise<string> {
  if (invoices.length === 0) {
    throw new Error('No invoices selected to save as PDF.');
  }

  const isLetterpad = opts.layoutMode === 'letterpad';
  const topReserveMm = isLetterpad
    ? Math.max(0.5, Number(opts.topMarginIn ?? 2.5)) * 25.4
    : 14;
  const bottomReserveMm = isLetterpad
    ? Math.max(0.5, Number(opts.bottomMarginIn ?? 3.0)) * 25.4
    : 16;

  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const marginX = 12;
  const contentWidth = pageWidth - marginX * 2;
  const maxBodyBottomY = pageHeight - bottomReserveMm;
  const logo = isLetterpad ? null : await rasterizeLogo(opts.branding.logoDataUrl);
  const printDateText = pdfFormatPrintDateTime(new Date());

  for (let invIdx = 0; invIdx < invoices.length; invIdx++) {
    if (invIdx > 0) {
      pdf.addPage();
    }
    const inv = invoices[invIdx];
    const cust = opts.customers.find((c) => c.id === inv.customerId);
    const linkedProject = inv.projectId
      ? (opts.projects || []).find((p) => p.id === inv.projectId)
      : undefined;
    const posted = isInvoicePosted(inv);
    const printableBanks = resolvePrintableInvoiceBankAccounts(inv, opts.bankAccounts || []);
    const statusLabel = posted ? `${inv.status} · Posted to GL` : 'Draft · Un-Posted';
    const accent: [number, number, number] = !posted
      ? [180, 83, 9]
      : inv.status === 'Paid'
      ? [4, 120, 87]
      : inv.status === 'Overdue'
      ? [185, 28, 28]
      : [2, 132, 199];

    let y = topReserveMm;
    if (isLetterpad) {
      // Letterpad mode: NO company letterhead header; compact Bill No + Print Date bar
      pdf.setFillColor(248, 250, 252);
      pdf.setDrawColor(203, 213, 225);
      pdf.roundedRect(marginX, y, contentWidth, 8.5, 1.2, 1.2, 'FD');

      pdf.setFont('courier', 'bold');
      pdf.setFontSize(10.5);
      pdf.setTextColor(15, 23, 42);
      pdf.text(`BILL NO: #${inv.invoiceNumber}`, marginX + 3, y + 5.6);

      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(8.2);
      pdf.setTextColor(51, 65, 85);
      pdf.text(`Print Date: ${printDateText}`, pageWidth - marginX - 3, y + 5.5, {
        align: 'right',
      });
      y += 11.5;
    } else {
      y = drawCompanyHeader(
        pdf,
        opts.branding,
        logo,
        'Official Billing Statement',
        'Service Invoice',
        `#${inv.invoiceNumber}`,
        statusLabel,
        accent
      );
    }

    // Billed To (Left) & Invoice Details (Right)
    const metaTopY = y;
    let leftMetaY = metaTopY;
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(isLetterpad ? 6.8 : 7.5);
    pdf.setTextColor(148, 163, 184);
    pdf.text('BILLED TO', marginX, leftMetaY);
    leftMetaY += isLetterpad ? 3.5 : 4.5;

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(isLetterpad ? 9.5 : 10.5);
    pdf.setTextColor(15, 23, 42);
    const custNameLines = pdf.splitTextToSize(inv.customerName, 96);
    for (const line of custNameLines) {
      pdf.text(line, marginX, leftMetaY);
      leftMetaY += isLetterpad ? 3.6 : 4.3;
    }

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(isLetterpad ? 7.2 : 8);
    pdf.setTextColor(71, 85, 105);
    const custMetaLines: string[] = [];
    if (cust?.code) custMetaLines.push(`Account Code: ${cust.code}`);
    if (cust?.contactPerson) custMetaLines.push(`Attn: ${cust.contactPerson}`);
    if (cust?.address) custMetaLines.push(cust.address);
    const phoneEmail = [cust?.mobile || cust?.phone, cust?.email].filter(Boolean).join(' · ');
    if (phoneEmail) custMetaLines.push(phoneEmail);
    if (cust?.taxId) custMetaLines.push(`Client NTN / Tax ID: ${cust.taxId}`);

    for (const line of custMetaLines) {
      const wrapped = pdf.splitTextToSize(line, 98);
      for (const wLine of wrapped) {
        pdf.text(wLine, marginX, leftMetaY);
        leftMetaY += isLetterpad ? 3.1 : 3.7;
      }
    }

    // Right column invoice details
    const detailColX = marginX + 108;
    const detailWidth = contentWidth - 108;
    let rightMetaY = metaTopY;
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(isLetterpad ? 6.8 : 7.5);
    pdf.setTextColor(148, 163, 184);
    pdf.text('INVOICE DETAILS', detailColX, rightMetaY);
    rightMetaY += isLetterpad ? 3.5 : 4.5;

    const detailRows: Array<[string, string, boolean?]> = [
      ['Issue Date', pdfFormatDate(inv.issueDate)],
      ['Due Date', pdfFormatDate(inv.dueDate), true],
      ['Currency', 'PKR'],
      ...(linkedProject ? [['Project', `${linkedProject.code} · ${linkedProject.name}`] as [string, string]] : []),
      ['Balance Due', `PKR ${pdfFmtAmount(inv.balanceDue)}`, true],
    ];

    for (const [label, val, boldVal] of detailRows) {
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(isLetterpad ? 7.2 : 8);
      pdf.setTextColor(100, 116, 139);
      pdf.text(label, detailColX, rightMetaY);

      pdf.setFont('courier', boldVal ? 'bold' : 'normal');
      pdf.setFontSize(isLetterpad ? 7.2 : 8);
      pdf.setTextColor(15, 23, 42);
      const clippedVal = pdf.splitTextToSize(val, detailWidth - 24)[0] || val;
      pdf.text(clippedVal, pageWidth - marginX, rightMetaY, { align: 'right' });

      pdf.setDrawColor(241, 245, 249);
      pdf.setLineWidth(0.2);
      pdf.line(detailColX, rightMetaY + 1.1, pageWidth - marginX, rightMetaY + 1.1);
      rightMetaY += isLetterpad ? 4.0 : 5.2;
    }

    y = Math.max(leftMetaY, rightMetaY) + (isLetterpad ? 1.8 : 3);
    pdf.setDrawColor(226, 232, 240);
    pdf.setLineWidth(0.3);
    pdf.line(marginX, y, pageWidth - marginX, y);
    y += isLetterpad ? 2.5 : 5;

    const hasEmpHours = inv.lineItems.some(
      (li) => li.lineType === 'employee_hours' || Boolean(li.employeeId)
    );
    const onlyEmpHours =
      inv.lineItems.length > 0 &&
      inv.lineItems.every((li) => li.lineType === 'employee_hours' || Boolean(li.employeeId));

    const drawTableHeader = (startY: number) => {
      pdf.setFillColor(248, 250, 252);
      pdf.rect(marginX, startY, contentWidth, isLetterpad ? 6.2 : 7.5, 'F');
      pdf.setDrawColor(226, 232, 240);
      pdf.setLineWidth(0.3);
      pdf.line(marginX, startY, pageWidth - marginX, startY);
      pdf.line(
        marginX,
        startY + (isLetterpad ? 6.2 : 7.5),
        pageWidth - marginX,
        startY + (isLetterpad ? 6.2 : 7.5)
      );

      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(isLetterpad ? 7.2 : 7.8);
      pdf.setTextColor(71, 85, 105);
      const textOffsetY = isLetterpad ? 4.2 : 5;
      pdf.text('#', marginX + 2.5, startY + textOffsetY);
      pdf.text(
        onlyEmpHours
          ? 'Employee & Work Details'
          : hasEmpHours
          ? 'Service / Employee Details'
          : 'Service Description',
        marginX + 10,
        startY + textOffsetY
      );
      pdf.text(
        onlyEmpHours ? 'Hours' : hasEmpHours ? 'Qty / Hrs' : 'Qty',
        marginX + 118,
        startY + textOffsetY,
        { align: 'right' }
      );
      pdf.text(
        onlyEmpHours ? 'Hour Rate' : hasEmpHours ? 'Rate (PKR)' : 'Unit Rate',
        marginX + 148,
        startY + textOffsetY,
        { align: 'right' }
      );
      pdf.text('Amount (PKR)', pageWidth - marginX - 2, startY + textOffsetY, { align: 'right' });
      return startY + (isLetterpad ? 7.5 : 9);
    };

    y = drawTableHeader(y);

    const ensurePageSpace = (neededMm: number) => {
      if (y + neededMm > maxBodyBottomY) {
        pdf.addPage();
        y = topReserveMm;
      }
    };

    for (let idx = 0; idx < inv.lineItems.length; idx++) {
      const li = inv.lineItems[idx];
      const isEmp = li.lineType === 'employee_hours' || Boolean(li.employeeId);
      const hrs = Number(li.workingHours ?? li.qty) || 0;
      const rateVal = Number(li.hourlyRate ?? li.unitPrice) || 0;

      const titleLine =
        isEmp && li.employeeName
          ? `${li.employeeName}${li.employeeCode ? ` (${li.employeeCode})` : ''}${
              li.roleOnProject || li.employeeDesignation
                ? ` · ${li.roleOnProject || li.employeeDesignation}`
                : ''
            }`
          : '';
      const descLines = pdf.splitTextToSize(li.description || '', 92);
      const detailLines = li.taskDetails
        ? pdf.splitTextToSize(`Details: ${li.taskDetails}`, 92)
        : [];
      const extraMeta =
        isEmp && (li.periodFrom || li.periodTo)
          ? `Period: ${li.periodFrom ? pdfFormatDate(li.periodFrom) : '—'} to ${
              li.periodTo ? pdfFormatDate(li.periodTo) : '—'
            }`
          : !isEmp && li.serviceType
          ? `Service Type: ${li.serviceType}`
          : '';

      const rowLineH = isLetterpad ? 3.2 : 3.8;
      const rowDetailH = isLetterpad ? 3.0 : 3.5;
      const rowHeight =
        (isLetterpad ? 2.2 : 3) +
        (titleLine ? rowLineH : 0) +
        Math.max(1, descLines.length) * rowLineH +
        detailLines.length * rowDetailH +
        (extraMeta ? rowDetailH : 0);

      if (y + rowHeight > maxBodyBottomY - 4) {
        pdf.addPage();
        y = drawTableHeader(topReserveMm);
      }

      let ry = y + (isLetterpad ? 2.6 : 3);
      pdf.setFont('courier', 'normal');
      pdf.setFontSize(isLetterpad ? 7.3 : 8);
      pdf.setTextColor(148, 163, 184);
      pdf.text(String(idx + 1).padStart(2, '0'), marginX + 2.5, ry);

      if (titleLine) {
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(isLetterpad ? 7.5 : 8.2);
        pdf.setTextColor(15, 23, 42);
        pdf.text(titleLine, marginX + 10, ry);
        ry += rowLineH;
      }

      pdf.setFont('helvetica', titleLine ? 'normal' : 'bold');
      pdf.setFontSize(isLetterpad ? 7.3 : 8);
      pdf.setTextColor(titleLine ? 51 : 15, titleLine ? 65 : 23, titleLine ? 85 : 42);
      for (const line of descLines) {
        pdf.text(line, marginX + 10, ry);
        ry += rowLineH;
      }

      if (detailLines.length > 0) {
        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(isLetterpad ? 6.8 : 7.3);
        pdf.setTextColor(100, 116, 139);
        for (const dLine of detailLines) {
          pdf.text(dLine, marginX + 10, ry);
          ry += rowDetailH;
        }
      }

      if (extraMeta) {
        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(isLetterpad ? 6.8 : 7.2);
        pdf.setTextColor(100, 116, 139);
        pdf.text(extraMeta, marginX + 10, ry);
        ry += rowDetailH;
      }

      pdf.setFont('courier', 'normal');
      pdf.setFontSize(isLetterpad ? 7.3 : 8);
      pdf.setTextColor(51, 65, 85);
      const valY = y + (isLetterpad ? 2.6 : 3);
      pdf.text(isEmp ? `${hrs.toFixed(2)} hrs` : String(li.qty), marginX + 118, valY, {
        align: 'right',
      });
      pdf.text(`${pdfFmtAmount(rateVal)}${isEmp ? '/hr' : ''}`, marginX + 148, valY, {
        align: 'right',
      });
      pdf.setFont('courier', 'bold');
      pdf.setTextColor(15, 23, 42);
      pdf.text(pdfFmtAmount(li.total), pageWidth - marginX - 2, valY, { align: 'right' });

      y += rowHeight + (isLetterpad ? 1.0 : 1.5);
      pdf.setDrawColor(241, 245, 249);
      pdf.setLineWidth(0.2);
      pdf.line(marginX, y, pageWidth - marginX, y);
    }

    y += isLetterpad ? 2.5 : 5;
    ensurePageSpace(isLetterpad ? 30 : 42);
    pdf.setDrawColor(226, 232, 240);
    pdf.setLineWidth(0.35);
    pdf.line(marginX, y, pageWidth - marginX, y);
    y += isLetterpad ? 2.5 : 5;

    // Bottom asymmetric summary
    const summaryStartY = y;
    const wordsText = `Pakistani Rupees ${pdfNumberToWords(inv.totalAmount)} Only`;
    const wordsWrapped = pdf.splitTextToSize(wordsText, 92);
    const wordsBoxH = 8 + wordsWrapped.length * 3.8;

    pdf.setFillColor(248, 250, 252);
    pdf.setDrawColor(226, 232, 240);
    pdf.roundedRect(marginX, y, 100, wordsBoxH, 1.5, 1.5, 'FD');

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7);
    pdf.setTextColor(100, 116, 139);
    pdf.text('TOTAL AMOUNT IN WORDS', marginX + 3, y + 4.5);

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8);
    pdf.setTextColor(15, 23, 42);
    wordsWrapped.forEach((wLine: string, wIdx: number) => {
      pdf.text(wLine, marginX + 3, y + 8.5 + wIdx * 3.8);
    });

    let leftBottomY = y + wordsBoxH + 4;
    if (inv.notes) {
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(7.2);
      pdf.setTextColor(100, 116, 139);
      pdf.text('REMITTANCE & REMARKS', marginX, leftBottomY);
      leftBottomY += 3.8;
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(7.8);
      pdf.setTextColor(51, 65, 85);
      for (const nLine of pdf.splitTextToSize(inv.notes, 98)) {
        pdf.text(nLine, marginX, leftBottomY);
        leftBottomY += 3.5;
      }
      leftBottomY += 2;
    }

    // Right financial summary stack
    const sumColX = marginX + 108;
    let rightSumY = summaryStartY + 2;
    const addSummaryRow = (
      label: string,
      value: string,
      color: [number, number, number] = [15, 23, 42],
      bold = false
    ) => {
      pdf.setFont('helvetica', bold ? 'bold' : 'normal');
      pdf.setFontSize(8.2);
      pdf.setTextColor(100, 116, 139);
      pdf.text(label, sumColX, rightSumY);
      pdf.setFont('courier', bold ? 'bold' : 'normal');
      pdf.setTextColor(color[0], color[1], color[2]);
      pdf.text(value, pageWidth - marginX, rightSumY, { align: 'right' });
      rightSumY += 4.8;
    };

    addSummaryRow('Current Charges Subtotal', `PKR ${pdfFmtAmount(inv.subtotal)}`);
    if (inv.discountAmount > 0) {
      addSummaryRow(
        `Discount${inv.discountType === 'Percentage' ? ` (${inv.discountValue}%)` : ''}`,
        `-PKR ${pdfFmtAmount(inv.discountAmount)}`,
        [4, 120, 87]
      );
    }
    if ((inv.taxAmount || 0) > 0) {
      addSummaryRow(
        `Tax${inv.taxRate ? ` (${inv.taxRate}%)` : ''}`,
        `+PKR ${pdfFmtAmount(inv.taxAmount || 0)}`
      );
    }
    if (inv.includePreviousBalance && inv.previousBalanceAmount > 0) {
      addSummaryRow(
        'Previous Balance C/F',
        `+PKR ${pdfFmtAmount(inv.previousBalanceAmount)}`,
        [180, 83, 9]
      );
    }

    pdf.setDrawColor(226, 232, 240);
    pdf.line(sumColX, rightSumY - 1.5, pageWidth - marginX, rightSumY - 1.5);
    rightSumY += 2;
    addSummaryRow('Total Invoice', `PKR ${pdfFmtAmount(inv.totalAmount)}`, [15, 23, 42], true);

    if (inv.paidAmount > 0) {
      addSummaryRow(
        'Less: Paid to Date',
        `-PKR ${pdfFmtAmount(inv.paidAmount)}`,
        [4, 120, 87],
        true
      );
    }

    // Net Balance Due box
    pdf.setFillColor(15, 23, 42);
    pdf.roundedRect(sumColX, rightSumY, contentWidth - 108, 12, 1.8, 1.8, 'F');
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(6.8);
    pdf.setTextColor(203, 213, 225);
    pdf.text('NET BALANCE DUE (PKR)', sumColX + 3, rightSumY + 4.3);
    pdf.setFont('courier', 'bold');
    pdf.setFontSize(10);
    pdf.setTextColor(255, 255, 255);
    pdf.text(`PKR ${pdfFmtAmount(inv.balanceDue)}`, pageWidth - marginX - 3, rightSumY + 8.8, {
      align: 'right',
    });
    rightSumY += 15;

    y = Math.max(leftBottomY, rightSumY) + 3;

    // Active Bank Accounts Section
    if (printableBanks.length > 0) {
      const cardGap = 4;
      const cardWidth =
        printableBanks.length >= 2 ? (contentWidth - cardGap) / 2 : contentWidth;
      const cardHeight = isLetterpad ? 17.5 : 22;
      const rowsNeeded = Math.ceil(printableBanks.length / 2);
      ensurePageSpace(rowsNeeded * (cardHeight + 2.5) + 8);

      pdf.setDrawColor(226, 232, 240);
      pdf.line(marginX, y, pageWidth - marginX, y);
      y += isLetterpad ? 3.2 : 4.5;

      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(isLetterpad ? 6.8 : 7.5);
      pdf.setTextColor(100, 116, 139);
      pdf.text(
        `BANK ACCOUNT DETAILS FOR PAYMENT (${printableBanks.length} ACTIVE ${
          printableBanks.length === 1 ? 'ACCOUNT' : 'ACCOUNTS'
        })`,
        marginX,
        y
      );
      y += isLetterpad ? 2.2 : 3;

      printableBanks.forEach((ba, baIdx) => {
        const colIdx = baIdx % 2;
        const rowIdx = Math.floor(baIdx / 2);
        const cx = marginX + colIdx * (cardWidth + cardGap);
        const cy = y + rowIdx * (cardHeight + 2.5);

        pdf.setFillColor(248, 250, 252);
        pdf.setDrawColor(226, 232, 240);
        pdf.roundedRect(cx, cy, cardWidth, cardHeight, 1.5, 1.5, 'FD');

        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(isLetterpad ? 7.5 : 8.2);
        pdf.setTextColor(15, 23, 42);
        pdf.text(ba.bankName, cx + 3, cy + (isLetterpad ? 3.8 : 4.5));

        pdf.setFont('courier', 'bold');
        pdf.setFontSize(isLetterpad ? 6.3 : 6.8);
        pdf.setTextColor(100, 116, 139);
        pdf.text(`OPTION ${baIdx + 1}`, cx + cardWidth - 3, cy + (isLetterpad ? 3.8 : 4.5), {
          align: 'right',
        });

        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(isLetterpad ? 6.9 : 7.5);
        pdf.setTextColor(51, 65, 85);
        pdf.text(`Account Name: ${ba.accountTitle}`, cx + 3, cy + (isLetterpad ? 7.4 : 9));

        pdf.setFont('courier', 'bold');
        pdf.setTextColor(15, 23, 42);
        pdf.text(`A/C No: ${ba.accountNumber}`, cx + 3, cy + (isLetterpad ? 10.8 : 13));

        if (ba.iban) {
          pdf.setFont('courier', 'normal');
          pdf.setFontSize(isLetterpad ? 6.4 : 7);
          pdf.setTextColor(71, 85, 105);
          pdf.text(`IBAN: ${ba.iban}`, cx + 3, cy + (isLetterpad ? 14 : 17));
        }
        if (ba.branchName && !isLetterpad) {
          pdf.setFont('helvetica', 'normal');
          pdf.setFontSize(6.8);
          pdf.setTextColor(100, 116, 139);
          const clippedBranch = pdf.splitTextToSize(`Branch: ${ba.branchName}`, cardWidth - 6)[0] || '';
          pdf.text(clippedBranch, cx + 3, cy + (ba.iban ? 20.5 : 17));
        }
      });

      y += rowsNeeded * (cardHeight + 2.5) + 1.5;
    }

    // Optional Agreement / Terms (skip or keep ultra-compact in letterpad mode; no corporate footer on letterpad)
    if (!isLetterpad && (inv.agreementDescription || inv.termsAndConditions)) {
      ensurePageSpace(20);
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(7.5);
      pdf.setTextColor(51, 65, 85);
      if (inv.agreementDescription) {
        pdf.text('Application License Agreement', marginX, y);
        y += 3.5;
        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(7.2);
        pdf.setTextColor(71, 85, 105);
        for (const aLine of pdf.splitTextToSize(inv.agreementDescription, contentWidth)) {
          ensurePageSpace(6);
          pdf.text(aLine, marginX, y);
          y += 3.3;
        }
        y += 2;
      }
      if (inv.termsAndConditions) {
        ensurePageSpace(12);
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(7.5);
        pdf.setTextColor(51, 65, 85);
        pdf.text('Terms & Conditions', marginX, y);
        y += 3.5;
        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(7.2);
        pdf.setTextColor(71, 85, 105);
        for (const tLine of pdf.splitTextToSize(inv.termsAndConditions, contentWidth)) {
          ensurePageSpace(6);
          pdf.text(tLine, marginX, y);
          y += 3.3;
        }
      }
    }

    // Corporate Footer anchored safely at bottom only in Corporate A4 mode (Letterpad reserves bottom 3" for pre-printed footer)
    if (!isLetterpad) {
      const footerY = Math.max(y + 6, pageHeight - 19);
      if (footerY <= pageHeight - 14) {
        pdf.setDrawColor(226, 232, 240);
        pdf.setLineWidth(0.3);
        pdf.line(marginX, footerY - 3, pageWidth - marginX, footerY - 3);
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(7.5);
        pdf.setTextColor(51, 65, 85);
        pdf.text(
          `Thank you for your continued business with ${opts.branding.companyName}.`,
          marginX,
          footerY + 1
        );
        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(7);
        pdf.setTextColor(100, 116, 139);
        pdf.text(
          'This is a system-generated service invoice and is valid without a physical signature or seal.',
          marginX,
          footerY + 4.8
        );

        pdf.setDrawColor(148, 163, 184);
        pdf.line(pageWidth - marginX - 48, footerY + 2, pageWidth - marginX, footerY + 2);
        pdf.setFont('helvetica', 'bold');
        pdf.setFontSize(7.5);
        pdf.setTextColor(30, 41, 59);
        pdf.text(`For ${opts.branding.companyName}`, pageWidth - marginX, footerY + 5.5, {
          align: 'right',
        });
      }
    }
  }

  const prefix = isLetterpad ? 'Letterpad-' : '';
  const filename =
    invoices.length === 1
      ? `${prefix}${invoices[0].invoiceNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`
      : `${prefix}Service-Invoices-${invoices.length}.pdf`;
  pdf.save(filename);
  return filename;
}

export async function downloadCashReceiptsPdf(
  receipts: PdfReceiptItem[],
  opts: {
    accounts: Account[];
    branding: PdfCompanyBranding;
  }
): Promise<string> {
  if (receipts.length === 0) {
    throw new Error('No receipts selected to save as PDF.');
  }

  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const marginX = 14;
  const contentWidth = pageWidth - marginX * 2;
  const logo = await rasterizeLogo(opts.branding.logoDataUrl);

  for (let idx = 0; idx < receipts.length; idx++) {
    if (idx > 0) pdf.addPage();
    const rcpt = receipts[idx];
    const matchedAcc = opts.accounts.find(
      (a) => a.code === rcpt.customerIdCode || a.name === rcpt.receivedFrom
    );
    const resolvedAddress = rcpt.address || matchedAcc?.address || '—';
    const resolvedPhone =
      rcpt.cityPhone ||
      [matchedAcc?.mobile, matchedAcc?.phone].filter(Boolean).join(' · ') ||
      '—';

    let y = drawCompanyHeader(
      pdf,
      opts.branding,
      logo,
      'Official Payment Acknowledgment',
      'Cash Receipt',
      `Voucher #${rcpt.voucherNo}`,
      'Received · Posted to General Ledger',
      [4, 120, 87]
    );

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7.5);
    pdf.setTextColor(148, 163, 184);
    pdf.text('RECEIVED WITH THANKS FROM', marginX, y);
    y += 4.5;

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(11);
    pdf.setTextColor(15, 23, 42);
    pdf.text(rcpt.receivedFrom, marginX, y);
    y += 4.5;

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8.2);
    pdf.setTextColor(71, 85, 105);
    pdf.text(`Account ID: ${rcpt.customerIdCode || '—'}`, marginX, y);
    y += 4;
    pdf.text(`Address: ${resolvedAddress}`, marginX, y);
    y += 4;
    pdf.text(`Contact: ${resolvedPhone}`, marginX, y);
    y += 6;

    // Voucher metadata grid
    pdf.setFillColor(248, 250, 252);
    pdf.setDrawColor(226, 232, 240);
    pdf.roundedRect(marginX, y, contentWidth, 24, 1.5, 1.5, 'FD');

    const rows: Array<[string, string]> = [
      ['Receipt Date', pdfFormatDate(rcpt.date)],
      ['Payment Mode', rcpt.paymentMode || 'Cash / Bank'],
      ['Deposit Account', rcpt.depositAccountName || 'Main Operating Account'],
      ['Reference', rcpt.referenceNo || '—'],
    ];
    let ry = y + 5;
    rows.forEach(([k, v], rIdx) => {
      const colX = rIdx % 2 === 0 ? marginX + 4 : marginX + contentWidth / 2 + 2;
      const rowY = ry + Math.floor(rIdx / 2) * 8;
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(7.5);
      pdf.setTextColor(100, 116, 139);
      pdf.text(k, colX, rowY);
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(8.2);
      pdf.setTextColor(15, 23, 42);
      pdf.text(v, colX, rowY + 3.8);
    });
    y += 29;

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8);
    pdf.setTextColor(100, 116, 139);
    pdf.text('NARRATION & PURPOSE', marginX, y);
    y += 4.2;
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8.8);
    pdf.setTextColor(15, 23, 42);
    for (const line of pdf.splitTextToSize(rcpt.narration || 'Payment Receipt', contentWidth)) {
      pdf.text(line, marginX, y);
      y += 4.2;
    }
    y += 5;

    // Amount Box
    pdf.setFillColor(15, 23, 42);
    pdf.roundedRect(marginX, y, contentWidth, 18, 2, 2, 'F');
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7.5);
    pdf.setTextColor(167, 243, 208);
    pdf.text('AMOUNT RECEIVED (PKR)', marginX + 5, y + 6);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8);
    pdf.setTextColor(226, 232, 240);
    pdf.text(
      `Pakistani Rupees ${pdfNumberToWords(rcpt.amount)} Only`,
      marginX + 5,
      y + 12.5
    );
    pdf.setFont('courier', 'bold');
    pdf.setFontSize(13);
    pdf.setTextColor(255, 255, 255);
    pdf.text(`PKR ${pdfFmtAmount(rcpt.amount)}`, pageWidth - marginX - 5, y + 11, {
      align: 'right',
    });

    const footerY = Math.max(y + 30, pageHeight - 22);
    pdf.setDrawColor(148, 163, 184);
    pdf.line(marginX, footerY, marginX + 52, footerY);
    pdf.line(pageWidth - marginX - 52, footerY, pageWidth - marginX, footerY);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7.5);
    pdf.setTextColor(51, 65, 85);
    pdf.text('Payer / Representative Signature', marginX, footerY + 4.5);
    pdf.text(`For ${opts.branding.companyName}`, pageWidth - marginX, footerY + 4.5, {
      align: 'right',
    });
  }

  const filename =
    receipts.length === 1
      ? `Receipt-${receipts[0].voucherNo.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`
      : `Cash-Receipts-${receipts.length}.pdf`;
  pdf.save(filename);
  return filename;
}

export async function downloadProposalOrAgreementPdf(
  params:
    | {
        mode: 'proposal';
        proposal: Proposal;
        revisionSnapshot?: ProposalRevisionSnapshot;
        bankAccounts?: CompanyBankAccount[];
        branding: PdfCompanyBranding;
      }
    | {
        mode: 'agreement';
        agreement: Agreement;
        bankAccounts?: CompanyBankAccount[];
        branding: PdfCompanyBranding;
      }
): Promise<string> {
  const isAgreement = params.mode === 'agreement';
  const agreement = isAgreement ? params.agreement : null;
  const proposal = !isAgreement ? params.proposal : null;
  const rev = !isAgreement ? params.revisionSnapshot : undefined;

  const docNumber = isAgreement ? agreement!.agreementNumber : proposal!.proposalNumber;
  const versionNum = isAgreement
    ? agreement!.proposalVersion
    : rev
    ? rev.version
    : proposal!.currentVersion;
  const title = isAgreement ? agreement!.title : rev ? rev.title : proposal!.title;
  const customerName = isAgreement
    ? agreement!.customerName
    : rev
    ? rev.customerName
    : proposal!.customerName;
  const lineItems = isAgreement ? agreement!.lineItems : rev ? rev.lineItems : proposal!.lineItems;
  const subtotal = isAgreement ? agreement!.subtotal : rev ? rev.subtotal : proposal!.subtotal;
  const totalAmount = isAgreement
    ? agreement!.totalAmount
    : rev
    ? rev.totalAmount
    : proposal!.totalAmount;
  const scopeSummary = isAgreement
    ? agreement!.scopeSummary
    : rev
    ? rev.scopeSummary
    : proposal!.scopeSummary;
  const deliverables = isAgreement
    ? agreement!.deliverables
    : rev
    ? rev.deliverables
    : proposal!.deliverables;
  const paymentTerms = isAgreement
    ? agreement!.paymentTerms
    : rev
    ? rev.paymentTerms
    : proposal!.paymentTerms;
  const docDate = isAgreement ? agreement!.agreementDate : proposal!.proposalDate;

  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const marginX = 14;
  const contentWidth = pageWidth - marginX * 2;
  const logo = await rasterizeLogo(params.branding.logoDataUrl);

  let y = drawCompanyHeader(
    pdf,
    params.branding,
    logo,
    isAgreement ? 'Formal Software Agreement' : 'Commercial Proposal',
    isAgreement ? 'Agreement' : 'Proposal',
    `${docNumber} (v${versionNum})`,
    `Date: ${pdfFormatDate(docDate)}`,
    [79, 70, 229]
  );

  const ensureSpace = (needed: number) => {
    if (y + needed > pageHeight - 16) {
      pdf.addPage();
      y = 14;
    }
  };

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(12);
  pdf.setTextColor(15, 23, 42);
  for (const tLine of pdf.splitTextToSize(title, contentWidth)) {
    pdf.text(tLine, marginX, y);
    y += 5;
  }
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8.5);
  pdf.setTextColor(71, 85, 105);
  pdf.text(`Prepared For: ${customerName}`, marginX, y);
  y += 6;

  if (scopeSummary) {
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8);
    pdf.text('EXECUTIVE SCOPE SUMMARY', marginX, y);
    y += 4;
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8);
    for (const line of pdf.splitTextToSize(scopeSummary, contentWidth)) {
      ensureSpace(6);
      pdf.text(line, marginX, y);
      y += 3.6;
    }
    y += 3;
  }

  if (deliverables) {
    ensureSpace(12);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8);
    pdf.text('KEY DELIVERABLES', marginX, y);
    y += 4;
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8);
    for (const line of pdf.splitTextToSize(deliverables, contentWidth)) {
      ensureSpace(6);
      pdf.text(line, marginX, y);
      y += 3.6;
    }
    y += 3;
  }

  ensureSpace(16);
  pdf.setFillColor(241, 245, 249);
  pdf.rect(marginX, y, contentWidth, 7, 'F');
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(7.8);
  pdf.setTextColor(51, 65, 85);
  pdf.text('Deliverable / Module', marginX + 3, y + 4.8);
  pdf.text('Qty', marginX + 125, y + 4.8, { align: 'right' });
  pdf.text('Unit Price', marginX + 152, y + 4.8, { align: 'right' });
  pdf.text('Line Total', pageWidth - marginX - 2, y + 4.8, { align: 'right' });
  y += 9;

  for (const li of lineItems) {
    ensureSpace(10);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8);
    pdf.setTextColor(15, 23, 42);
    pdf.text(li.title || 'Item', marginX + 3, y + 3);
    pdf.setFont('courier', 'normal');
    pdf.text(String(li.qty), marginX + 125, y + 3, { align: 'right' });
    pdf.text(pdfFmtAmount(li.unitPrice), marginX + 152, y + 3, { align: 'right' });
    pdf.setFont('courier', 'bold');
    pdf.text(pdfFmtAmount(li.total), pageWidth - marginX - 2, y + 3, { align: 'right' });
    y += 6.5;
  }

  y += 3;
  ensureSpace(18);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8.5);
  pdf.text(`Subtotal: PKR ${pdfFmtAmount(subtotal)}`, pageWidth - marginX, y, { align: 'right' });
  y += 5;
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(10);
  pdf.text(
    `${isAgreement ? 'Total Contract Value' : 'Net Proposal Total'}: PKR ${pdfFmtAmount(totalAmount)}`,
    pageWidth - marginX,
    y,
    { align: 'right' }
  );
  y += 5;
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(7.8);
  pdf.text(`Amount in Words: PKR ${pdfNumberToWords(totalAmount)} Only`, marginX, y);
  y += 6;

  if (paymentTerms) {
    ensureSpace(12);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8);
    pdf.text('PAYMENT TERMS', marginX, y);
    y += 4;
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7.8);
    for (const line of pdf.splitTextToSize(paymentTerms, contentWidth)) {
      ensureSpace(6);
      pdf.text(line, marginX, y);
      y += 3.5;
    }
  }

  const docBanks = resolvePrintableInvoiceBankAccounts(
    {
      showBankAccounts: isAgreement ? agreement!.showBankAccounts : proposal!.showBankAccounts,
      paymentBankAccounts: isAgreement
        ? agreement!.paymentBankAccounts
        : proposal!.paymentBankAccounts,
    },
    params.bankAccounts || []
  );
  if (docBanks.length > 0) {
    y += 3;
    ensureSpace(18);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8);
    pdf.text('REMITTANCE BANK ACCOUNTS', marginX, y);
    y += 4;
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7.8);
    for (const ba of docBanks) {
      ensureSpace(8);
      pdf.text(
        `${ba.bankName} · Title: ${ba.accountTitle} · A/C: ${ba.accountNumber}${
          ba.iban ? ` · IBAN: ${ba.iban}` : ''
        }`,
        marginX,
        y
      );
      y += 4;
    }
  }

  const filename = `${docNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}-v${versionNum}.pdf`;
  pdf.save(filename);
  return filename;
}

export function profileToPdfBranding(profile?: CompanyProfile | null): PdfCompanyBranding {
  const line3Parts = [profile?.addressLine3, profile?.city, profile?.country]
    .map((v) => (v || '').trim())
    .filter(Boolean);
  return {
    companyName: profile?.companyName || 'POWERSOFT360',
    tagline: profile?.tagline || 'Innovation to move forward!',
    addressLine1: profile?.addressLine1 || '',
    addressLine2: profile?.addressLine2 || '',
    addressLine3: line3Parts.join(', '),
    phone: profile?.phone || '',
    email: profile?.email || '',
    website: profile?.website || '',
    taxId: profile?.taxId || '',
    logoDataUrl: profile?.logoDataUrl || '',
  };
}
