import { jsPDF } from 'jspdf';
import {
  Account,
  formatCurrency,
  Invoice,
  JournalEntry,
  Payment,
} from '../types/cms';
import { PdfCompanyBranding } from './invoicePdf';

export type LedgerPdfBranding = PdfCompanyBranding & { letterEmail?: string };

const DEFAULT_LOGO_PATH = '/assets/aistudio/PS360_f1054ca6.png';

export interface LedgerTransactionRow {
  key: string;
  entry: JournalEntry;
  lineIndex: number;
  date: string;
  voucherNo: string;
  sourceLabel: string;
  contraLabel: string;
  narration: string;
  referenceText: string;
  debit: number;
  credit: number;
  runningBalance: number;
  linkedInvoice?: Invoice;
  linkedPayment?: Payment;
}

export function formatLedgerBalance(
  amount: number,
  normalBalance: 'Debit' | 'Credit'
): { formatted: string; side: 'Dr' | 'Cr'; isOpposite: boolean } {
  const safe = Number.isFinite(amount) ? Number(amount.toFixed(2)) : 0;
  const naturalSide: 'Dr' | 'Cr' = normalBalance === 'Debit' ? 'Dr' : 'Cr';
  const oppositeSide: 'Dr' | 'Cr' = naturalSide === 'Dr' ? 'Cr' : 'Dr';
  const isOpposite = safe < -0.005;
  const side = Math.abs(safe) < 0.005 ? naturalSide : isOpposite ? oppositeSide : naturalSide;
  const formatted = new Intl.NumberFormat('en-PK', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Math.abs(safe));
  return {
    formatted: `PKR ${formatted}`,
    side,
    isOpposite,
  };
}

export function getJournalSourceLabel(je: JournalEntry): string {
  switch (je.referenceType) {
    case 'ServiceInvoice':
      return 'Sales Invoice';
    case 'Subscription':
      return 'Subscription Inv.';
    case 'InvoicePayment':
      return 'Payment Receipt';
    case 'CashVoucher': {
      const upper = (je.entryNumber || '').toUpperCase();
      if (upper.startsWith('CRV')) return 'Cash Receipt';
      if (upper.startsWith('CPV')) return 'Cash Payment';
      return 'Cash Voucher';
    }
    case 'BankTransfer': {
      const upper = (je.entryNumber || '').toUpperCase();
      if (upper.startsWith('BRV')) return 'Bank Receipt';
      if (upper.startsWith('BPV')) return 'Bank Payment';
      return 'Bank Voucher';
    }
    case 'Payroll':
      return 'Payroll Voucher';
    case 'LoanDisbursement':
      return 'Loan Voucher';
    default:
      return 'Journal Voucher';
  }
}

export function getVoucherDocumentTitle(je: JournalEntry): string {
  switch (je.referenceType) {
    case 'ServiceInvoice':
      return 'SALES INVOICE JOURNAL VOUCHER';
    case 'Subscription':
      return 'SUBSCRIPTION BILLING VOUCHER';
    case 'InvoicePayment':
      return 'PAYMENT RECEIPT VOUCHER';
    case 'CashVoucher': {
      const upper = (je.entryNumber || '').toUpperCase();
      if (upper.startsWith('CRV')) return 'CASH RECEIPT VOUCHER (CRV)';
      if (upper.startsWith('CPV')) return 'CASH PAYMENT VOUCHER (CPV)';
      return 'CASH VOUCHER';
    }
    case 'BankTransfer': {
      const upper = (je.entryNumber || '').toUpperCase();
      if (upper.startsWith('BRV')) return 'BANK RECEIPT VOUCHER (BRV)';
      if (upper.startsWith('BPV')) return 'BANK PAYMENT VOUCHER (BPV)';
      return 'BANK TRANSFER VOUCHER';
    }
    case 'Payroll':
      return 'PAYROLL DISBURSEMENT VOUCHER';
    case 'LoanDisbursement':
      return 'EMPLOYEE LOAN VOUCHER';
    default:
      return 'GENERAL JOURNAL VOUCHER (JV)';
  }
}

function pdfFormatDate(isoDate: string): string {
  const parts = (isoDate || '').split('-');
  if (parts.length !== 3) return isoDate || '—';
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const idx = Number(parts[1]) - 1;
  if (idx >= 0 && idx < 12) return `${parts[2]} ${months[idx]} ${parts[0]}`;
  return isoDate;
}

function pdfAmt(n: number): string {
  return (Number(n) || 0).toLocaleString('en-PK', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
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
        const targetHeightMm = 11.5;
        const targetWidthMm = Math.min(54, (natW / natH) * targetHeightMm);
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

function drawCorporateHeader(
  pdf: jsPDF,
  branding: LedgerPdfBranding,
  logo: { dataUrl: string; widthMm: number; heightMm: number } | null,
  rightTitle: string,
  rightSublines: string[]
): number {
  const pageWidth = pdf.internal.pageSize.getWidth();
  const marginX = 14;
  let leftBottomY = 14;

  if (logo) {
    pdf.addImage(logo.dataUrl, 'PNG', marginX, 11, logo.widthMm, logo.heightMm);
    leftBottomY = 11 + logo.heightMm + 2;
  }

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(logo ? 9.5 : 14);
  pdf.setTextColor(15, 23, 42);
  pdf.text(branding.companyName || 'POWERSOFT360', marginX, leftBottomY + 2);

  const addr = [branding.addressLine1, branding.addressLine2, branding.addressLine3]
    .map((s) => (s || '').trim())
    .filter(Boolean)
    .join(', ');
  const contact = [branding.phone ? `Tel: ${branding.phone}` : '', branding.letterEmail || branding.email || '']
    .filter(Boolean)
    .join(' · ');

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(7.5);
  pdf.setTextColor(71, 85, 105);
  let ly = leftBottomY + 6;
  if (addr) {
    pdf.text(addr.slice(0, 90), marginX, ly);
    ly += 3.5;
  }
  if (contact) {
    pdf.text(contact.slice(0, 90), marginX, ly);
    ly += 3.5;
  }

  // Right side title & metadata
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(12);
  pdf.setTextColor(15, 23, 42);
  pdf.text(rightTitle, pageWidth - marginX, 16, { align: 'right' });

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8);
  pdf.setTextColor(71, 85, 105);
  let ry = 21;
  for (const sub of rightSublines) {
    pdf.text(sub, pageWidth - marginX, ry, { align: 'right' });
    ry += 4;
  }

  const ruleY = Math.max(ly + 2, ry + 2);
  pdf.setDrawColor(15, 23, 42);
  pdf.setLineWidth(0.5);
  pdf.line(marginX, ruleY, pageWidth - marginX, ruleY);
  return ruleY + 6;
}

export async function downloadAccountLedgerPdf(params: {
  account: Account;
  fromDate: string;
  toDate: string;
  openingBalance: number;
  closingBalance: number;
  totalDebit: number;
  totalCredit: number;
  rows: LedgerTransactionRow[];
  branding: LedgerPdfBranding;
}): Promise<string> {
  const {
    account,
    fromDate,
    toDate,
    openingBalance,
    closingBalance,
    totalDebit,
    totalCredit,
    rows,
    branding,
  } = params;

  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const marginX = 14;
  const contentWidth = pageWidth - marginX * 2;
  const logo = await rasterizeLogo(branding.logoDataUrl);

  const periodLabel =
    fromDate || toDate
      ? `Period: ${fromDate ? pdfFormatDate(fromDate) : 'Start'} to ${toDate ? pdfFormatDate(toDate) : 'Present'}`
      : 'Period: All Dates';

  let y = drawCorporateHeader(pdf, branding, logo, 'GENERAL LEDGER STATEMENT', [
    `${account.code} — ${account.name}`,
    `${account.accountType} · ${account.subType} (${account.normalBalance} Normal)`,
    periodLabel,
  ]);

  // Summary strip
  const openFmt = formatLedgerBalance(openingBalance, account.normalBalance);
  const closeFmt = formatLedgerBalance(closingBalance, account.normalBalance);

  pdf.setFillColor(248, 250, 252);
  pdf.setDrawColor(226, 232, 240);
  pdf.setLineWidth(0.3);
  pdf.roundedRect(marginX, y, contentWidth, 14, 1.5, 1.5, 'FD');

  const cardW = contentWidth / 4;
  const stats = [
    { label: 'Opening Balance', val: `${openFmt.formatted} ${openFmt.side}` },
    { label: 'Total Debit', val: `PKR ${pdfAmt(totalDebit)}` },
    { label: 'Total Credit', val: `PKR ${pdfAmt(totalCredit)}` },
    { label: 'Closing Balance', val: `${closeFmt.formatted} ${closeFmt.side}` },
  ];
  stats.forEach((st, idx) => {
    const cx = marginX + idx * cardW + 3;
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7);
    pdf.setTextColor(100, 116, 139);
    pdf.text(st.label, cx, y + 4.8);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8.5);
    pdf.setTextColor(15, 23, 42);
    pdf.text(st.val, cx, y + 10.5);
  });
  y += 19;

  // Table column X layout (total 182mm):
  // Date (21) | Voucher (26) | Particulars (61) | Debit (24) | Credit (24) | Balance (26)
  const colDate = marginX;
  const colVoucher = colDate + 21;
  const colPart = colVoucher + 27;
  const colDebitRight = colPart + 82;
  const colCreditRight = colDebitRight + 25;
  const colBalRight = pageWidth - marginX - 1;

  const drawTableHeader = () => {
    pdf.setFillColor(15, 23, 42);
    pdf.rect(marginX, y, contentWidth, 7, 'F');
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7.5);
    pdf.setTextColor(255, 255, 255);
    pdf.text('Date', colDate + 1.5, y + 4.7);
    pdf.text('Voucher / Doc #', colVoucher + 1, y + 4.7);
    pdf.text('Particulars / Contra Account', colPart + 1, y + 4.7);
    pdf.text('Debit (PKR)', colDebitRight, y + 4.7, { align: 'right' });
    pdf.text('Credit (PKR)', colCreditRight, y + 4.7, { align: 'right' });
    pdf.text('Balance', colBalRight, y + 4.7, { align: 'right' });
    y += 7;
  };

  drawTableHeader();

  // Opening Balance row
  pdf.setFillColor(241, 245, 249);
  pdf.rect(marginX, y, contentWidth, 6.5, 'F');
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(7.5);
  pdf.setTextColor(51, 65, 85);
  pdf.text(fromDate ? pdfFormatDate(fromDate) : 'Opening', colDate + 1.5, y + 4.4);
  pdf.text('OPENING', colVoucher + 1, y + 4.4);
  pdf.text('Opening Balance b/f', colPart + 1, y + 4.4);
  pdf.text(`${pdfAmt(Math.abs(openingBalance))} ${openFmt.side}`, colBalRight, y + 4.4, {
    align: 'right',
  });
  y += 6.5;

  for (const row of rows) {
    const descParts = [
      row.contraLabel ? `${row.contraLabel}` : '',
      row.narration || '',
      row.linkedInvoice ? `[Invoice: ${row.linkedInvoice.invoiceNumber}]` : '',
    ].filter(Boolean);
    const wrappedDesc = pdf.splitTextToSize(descParts.join(' — '), 56);
    const rowH = Math.max(6.8, wrappedDesc.length * 3.6 + 2.6);

    if (y + rowH > pageHeight - 18) {
      pdf.addPage();
      y = 14;
      drawTableHeader();
    }

    pdf.setDrawColor(226, 232, 240);
    pdf.setLineWidth(0.2);
    pdf.line(marginX, y + rowH, pageWidth - marginX, y + rowH);

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7.5);
    pdf.setTextColor(51, 65, 85);
    pdf.text(pdfFormatDate(row.date), colDate + 1.5, y + 4.3);

    pdf.setFont('courier', 'bold');
    pdf.setFontSize(7.2);
    pdf.setTextColor(15, 23, 42);
    pdf.text((row.voucherNo || '—').slice(0, 16), colVoucher + 1, y + 4.3);

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7.3);
    pdf.setTextColor(30, 41, 59);
    wrappedDesc.forEach((line: string, idx: number) => {
      pdf.text(line, colPart + 1, y + 4.2 + idx * 3.6);
    });

    pdf.setFont('courier', 'normal');
    pdf.setFontSize(7.4);
    pdf.setTextColor(15, 23, 42);
    pdf.text(row.debit > 0 ? pdfAmt(row.debit) : '—', colDebitRight, y + 4.3, {
      align: 'right',
    });
    pdf.text(row.credit > 0 ? pdfAmt(row.credit) : '—', colCreditRight, y + 4.3, {
      align: 'right',
    });

    const rbFmt = formatLedgerBalance(row.runningBalance, account.normalBalance);
    pdf.setFont('courier', 'bold');
    pdf.text(`${pdfAmt(Math.abs(row.runningBalance))} ${rbFmt.side}`, colBalRight, y + 4.3, {
      align: 'right',
    });

    y += rowH;
  }

  // Closing Totals row
  if (y + 9 > pageHeight - 16) {
    pdf.addPage();
    y = 14;
  }
  pdf.setFillColor(241, 245, 249);
  pdf.rect(marginX, y, contentWidth, 7.5, 'F');
  pdf.setDrawColor(15, 23, 42);
  pdf.setLineWidth(0.4);
  pdf.line(marginX, y, pageWidth - marginX, y);

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8);
  pdf.setTextColor(15, 23, 42);
  pdf.text('Period Totals & Closing Balance c/f', colDate + 1.5, y + 5);
  pdf.setFont('courier', 'bold');
  pdf.text(pdfAmt(totalDebit), colDebitRight, y + 5, { align: 'right' });
  pdf.text(pdfAmt(totalCredit), colCreditRight, y + 5, { align: 'right' });
  pdf.text(`${pdfAmt(Math.abs(closingBalance))} ${closeFmt.side}`, colBalRight, y + 5, {
    align: 'right',
  });

  // Page numbers
  const totalPages = pdf.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    pdf.setPage(p);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7);
    pdf.setTextColor(100, 116, 139);
    pdf.text(
      `${branding.companyName || 'POWERSOFT360'} · Ledger: ${account.code} ${account.name}`,
      marginX,
      pageHeight - 8
    );
    pdf.text(`Page ${p} of ${totalPages}`, pageWidth - marginX, pageHeight - 8, {
      align: 'right',
    });
  }

  const filename = `Ledger-${account.code}-${account.name.replace(/[^a-zA-Z0-9]+/g, '-').slice(0, 30)}.pdf`;
  pdf.save(filename);
  return filename;
}

export async function downloadVoucherPdf(params: {
  entry: JournalEntry;
  linkedInvoice?: Invoice;
  linkedPayment?: Payment;
  branding: LedgerPdfBranding;
}): Promise<string> {
  const { entry, linkedInvoice, linkedPayment, branding } = params;
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const marginX = 14;
  const contentWidth = pageWidth - marginX * 2;
  const logo = await rasterizeLogo(branding.logoDataUrl);

  const sublines = [
    `Voucher #: ${entry.entryNumber}`,
    `Date: ${pdfFormatDate(entry.entryDate)} · Status: ${entry.status}`,
    ...(linkedInvoice ? [`Linked Invoice: ${linkedInvoice.invoiceNumber}`] : []),
  ];

  let y = drawCorporateHeader(
    pdf,
    branding,
    logo,
    getVoucherDocumentTitle(entry),
    sublines
  );

  // Narration & Source metadata box
  pdf.setFillColor(248, 250, 252);
  pdf.setDrawColor(226, 232, 240);
  pdf.setLineWidth(0.3);
  const narrLines = pdf.splitTextToSize(entry.description || '—', contentWidth - 8);
  const infoHeight = 14 + narrLines.length * 4.2 + (linkedPayment ? 6 : 0);
  pdf.roundedRect(marginX, y, contentWidth, infoHeight, 1.5, 1.5, 'FD');

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(7.5);
  pdf.setTextColor(100, 116, 139);
  pdf.text(`SOURCE: ${getJournalSourceLabel(entry).toUpperCase()}`, marginX + 4, y + 5.2);
  if (linkedPayment) {
    pdf.text(
      `PAYMENT: ${linkedPayment.method}${linkedPayment.reference ? ` (${linkedPayment.reference})` : ''} · ${linkedPayment.paymentDate}`,
      pageWidth - marginX - 4,
      y + 5.2,
      { align: 'right' }
    );
  }
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9);
  pdf.setTextColor(15, 23, 42);
  narrLines.forEach((ln: string, i: number) => {
    pdf.text(ln, marginX + 4, y + 11 + i * 4.2);
  });
  y += infoHeight + 6;

  // Accounting Lines Table
  const colCode = marginX + 2;
  const colTitle = marginX + 28;
  const colMemo = marginX + 86;
  const colDebitR = marginX + contentWidth - 30;
  const colCreditR = marginX + contentWidth - 2;

  pdf.setFillColor(15, 23, 42);
  pdf.rect(marginX, y, contentWidth, 7.5, 'F');
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(7.8);
  pdf.setTextColor(255, 255, 255);
  pdf.text('Account Code', colCode, y + 5);
  pdf.text('Account Title', colTitle, y + 5);
  pdf.text('Memo / Reference', colMemo, y + 5);
  pdf.text('Debit (PKR)', colDebitR, y + 5, { align: 'right' });
  pdf.text('Credit (PKR)', colCreditR, y + 5, { align: 'right' });
  y += 7.5;

  for (const line of entry.lines) {
    const refs = [
      line.memo || '',
      line.referenceNo ? `Ref:${line.referenceNo}` : '',
      line.lcNo ? `LC:${line.lcNo}` : '',
      line.clrNo ? `CLR:${line.clrNo}` : '',
    ]
      .filter(Boolean)
      .join(' · ');
    const titleWrapped = pdf.splitTextToSize(line.accountName || '—', 54);
    const memoWrapped = pdf.splitTextToSize(refs || '—', 46);
    const maxLines = Math.max(titleWrapped.length, memoWrapped.length, 1);
    const rowH = Math.max(7, maxLines * 4 + 3);

    pdf.setDrawColor(226, 232, 240);
    pdf.setLineWidth(0.2);
    pdf.line(marginX, y + rowH, pageWidth - marginX, y + rowH);

    pdf.setFont('courier', 'normal');
    pdf.setFontSize(7.5);
    pdf.setTextColor(71, 85, 105);
    pdf.text(line.accountCode || '—', colCode, y + 4.8);

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8);
    pdf.setTextColor(15, 23, 42);
    titleWrapped.forEach((tLine: string, idx: number) => {
      pdf.text(tLine, colTitle, y + 4.8 + idx * 4);
    });

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7.5);
    pdf.setTextColor(71, 85, 105);
    memoWrapped.forEach((mLine: string, idx: number) => {
      pdf.text(mLine, colMemo, y + 4.8 + idx * 4);
    });

    pdf.setFont('courier', 'bold');
    pdf.setFontSize(8);
    pdf.setTextColor(15, 23, 42);
    pdf.text(line.debit > 0 ? pdfAmt(line.debit) : '—', colDebitR, y + 4.8, { align: 'right' });
    pdf.text(line.credit > 0 ? pdfAmt(line.credit) : '—', colCreditR, y + 4.8, { align: 'right' });

    y += rowH;
  }

  // Totals row
  pdf.setFillColor(241, 245, 249);
  pdf.rect(marginX, y, contentWidth, 8, 'F');
  pdf.setDrawColor(15, 23, 42);
  pdf.setLineWidth(0.4);
  pdf.line(marginX, y, pageWidth - marginX, y);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8.5);
  pdf.setTextColor(15, 23, 42);
  pdf.text('Balanced Voucher Total (PKR)', colCode, y + 5.3);
  pdf.setFont('courier', 'bold');
  pdf.text(formatCurrency(entry.totalDebit).replace(/^PKR /, ''), colDebitR, y + 5.3, {
    align: 'right',
  });
  pdf.text(formatCurrency(entry.totalCredit).replace(/^PKR /, ''), colCreditR, y + 5.3, {
    align: 'right',
  });
  y += 22;

  // Signature Footer
  const sigY = Math.min(pageHeight - 28, Math.max(y + 8, 120));
  const sigW = 46;
  const positions = [marginX + 6, marginX + 68, marginX + 130];
  const labels = ['Prepared By', 'Checked By', 'Authorized Signatory'];
  positions.forEach((sx, idx) => {
    pdf.setDrawColor(148, 163, 184);
    pdf.setLineWidth(0.35);
    pdf.line(sx, sigY, sx + sigW, sigY);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7.5);
    pdf.setTextColor(71, 85, 105);
    pdf.text(labels[idx], sx + sigW / 2, sigY + 4.2, { align: 'center' });
  });

  const filename = `Voucher-${entry.entryNumber.replace(/[^a-zA-Z0-9-]+/g, '-')}.pdf`;
  pdf.save(filename);
  return filename;
}
