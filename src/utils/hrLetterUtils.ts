import { jsPDF } from 'jspdf';
import {
  HR_LETTER_TYPES,
  HrLetter,
  HrLetterType,
} from '../types/cms';
import {
  CompanyBranding,
  DEFAULT_COMPANY_LOGO_URL,
  formatDmySlash,
  loadCompanyBranding,
} from '../components/PrintTemplates';

export const DEFAULT_HR_SIGNER = {
  signerName: 'Mahmood Ahmad',
  signerTitle: 'Chief Executive Officer',
};

export const DEFAULT_HR_LETTER_TEMPLATES: Record<HrLetterType, string> = {
  offer: `Dear {{name}},

We are pleased to offer you the position of {{position}} in the {{department}} department at {{company_name}}. Your anticipated joining date is {{joining_date}}.

Your monthly gross compensation will be {{salary}} ({{salary_words}}), payable in accordance with company payroll policy. You will initially serve a three-month probationary period during which your performance and role alignment will be evaluated.

Please confirm your acceptance of this offer by signing and returning a copy of this letter prior to your joining date.

----
CANDIDATE ACCEPTANCE & SIGNATURE

I, {{name}}, accept this offer of employment for the position of {{position}} in the {{department}} department at a monthly salary of {{salary}} ({{salary_words}}), with my joining date on {{joining_date}}.

Candidate Signature: ______________________________    Date: ________________`,

  appointment: `Dear {{name}},

Further to your acceptance of our employment offer, {{company_name}} is pleased to confirm your appointment as {{position}} in the {{department}} department (Employee Code: {{emp_code}}), effective from {{joining_date}}.

Your current monthly salary is {{salary}} ({{salary_words}}). Your employment will be governed by the HR policies, confidentiality obligations, and working schedule established by the company from time to time.

We welcome you to {{company_name}} and look forward to a mutually rewarding association.

----
EMPLOYEE ACCEPTANCE & ACKNOWLEDGEMENT

I, {{name}} ({{emp_code}}), acknowledge receipt of this Appointment Letter and accept the position of {{position}} ({{department}}) at a monthly salary of {{salary}} ({{salary_words}}), effective {{joining_date}}.

Employee Signature: _______________________________    Date: ________________`,

  confirmation: `Dear {{name}},

Following the successful completion of your probationary review, we are pleased to confirm your permanent appointment as {{position}} in the {{department}} department (Employee Code: {{emp_code}}) at {{company_name}}, effective from {{issue_date}}.

Your original joining date of {{joining_date}} remains unchanged, and your current monthly compensation is {{salary}} ({{salary_words}}).

We appreciate your contributions to the team and look forward to your continued growth with us.`,

  salary_certificate: `TO WHOM IT MAY CONCERN

This is to certify that {{name}} (Employee Code: {{emp_code}}) is a full-time employee of {{company_name}}, currently serving as {{position}} in the {{department}} department since {{joining_date}}.

Their current gross monthly salary is {{salary}} ({{salary_words}}).

This certificate is issued upon the employee's request for verification purposes without any financial liability on the part of the company.`,

  experience: `TO WHOM IT MAY CONCERN

This is to certify that {{name}} (Employee Code: {{emp_code}}) served with {{company_name}} from {{joining_date}} as {{position}} in the {{department}} department.

During their tenure, their last drawn monthly compensation was {{salary}} ({{salary_words}}). They demonstrated professionalism, technical competence, and dedication in all assigned responsibilities.

We wish them every success in their future endeavors.`,
};

const ONES_LOWER = [
  '',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen',
];

const TENS_LOWER = [
  '',
  '',
  'twenty',
  'thirty',
  'forty',
  'fifty',
  'sixty',
  'seventy',
  'eighty',
  'ninety',
];

function twoDigitsLower(n: number): string {
  if (n <= 0) return '';
  if (n < 20) return ONES_LOWER[n];
  const t = Math.floor(n / 10);
  const o = n % 10;
  return o > 0 ? `${TENS_LOWER[t]}-${ONES_LOWER[o]}` : TENS_LOWER[t];
}

function integerToSouthAsianWords(n: number): string {
  if (n <= 0) return 'zero';

  const parts: string[] = [];
  const crores = Math.floor(n / 10000000);
  let rem = n % 10000000;

  if (crores > 0) {
    parts.push(`${integerToSouthAsianWords(crores)} crore`);
  }

  const lakhs = Math.floor(rem / 100000);
  rem = rem % 100000;
  if (lakhs > 0) {
    parts.push(`${twoDigitsLower(lakhs)} lakh`);
  }

  const thousands = Math.floor(rem / 1000);
  rem = rem % 1000;
  if (thousands > 0) {
    parts.push(`${twoDigitsLower(thousands)} thousand`);
  }

  const hundreds = Math.floor(rem / 100);
  rem = rem % 100;
  if (hundreds > 0) {
    parts.push(`${ONES_LOWER[hundreds]} hundred`);
  }

  if (rem > 0) {
    parts.push(twoDigitsLower(rem));
  }

  return parts.join(' ').trim();
}

/**
 * Formats an amount in Pakistani / South Asian Rupees numbering
 * (e.g., 100001 -> "Rupees one lakh one only").
 */
export function pkrSalaryInWords(amount: number): string {
  const safe = Math.max(0, Number(amount) || 0);
  const totalPaisa = Math.round(safe * 100);
  const whole = Math.floor(totalPaisa / 100);
  const paisa = totalPaisa % 100;

  const wholeWords = integerToSouthAsianWords(whole);
  if (paisa > 0) {
    return `Rupees ${wholeWords} and ${twoDigitsLower(paisa)} paisa only`;
  }
  return `Rupees ${wholeWords} only`;
}

export function formatPkrAmount(amount: number): string {
  const safe = Math.max(0, Number(amount) || 0);
  return `PKR ${new Intl.NumberFormat('en-PK', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(safe)}`;
}

export interface LetterTemplateContext {
  name: string;
  empCode?: string;
  position: string;
  department: string;
  joiningDate: string;
  monthlySalary?: number;
  issueDate: string;
  companyName: string;
  signerName: string;
  signerTitle: string;
}

export function hasPrintableSalary(letter: {
  monthlySalary?: number;
  showSalary?: boolean;
}): boolean {
  return (
    letter.showSalary !== false &&
    typeof letter.monthlySalary === 'number' &&
    letter.monthlySalary > 0
  );
}

export function interpolateLetterTemplate(
  template: string,
  ctx: LetterTemplateContext
): string {
  const hasSalary = typeof ctx.monthlySalary === 'number' && ctx.monthlySalary > 0;
  const salaryFormatted = hasSalary ? formatPkrAmount(ctx.monthlySalary!) : '';
  const salaryWords = hasSalary ? pkrSalaryInWords(ctx.monthlySalary!) : '';
  const joiningFormatted = ctx.joiningDate ? formatDmySlash(ctx.joiningDate) : '—';
  const issueFormatted = ctx.issueDate ? formatDmySlash(ctx.issueDate) : '—';

  let source = template;
  if (!hasSalary) {
    source = source
      .replace(
        /Your monthly gross compensation will be \{\{\s*salary\s*\}\}\s*\(\{\{\s*salary_words\s*\}\}\),\s*payable in accordance with company payroll policy\.\s*/gi,
        ''
      )
      .replace(
        /Your current monthly salary is \{\{\s*salary\s*\}\}\s*\(\{\{\s*salary_words\s*\}\}\)\.\s*/gi,
        ''
      )
      .replace(
        /,?\s*and your current monthly compensation is \{\{\s*salary\s*\}\}\s*\(\{\{\s*salary_words\s*\}\}\)/gi,
        ''
      )
      .replace(
        /Their current gross monthly salary is \{\{\s*salary\s*\}\}\s*\(\{\{\s*salary_words\s*\}\}\)\.\s*/gi,
        ''
      )
      .replace(
        /During their tenure,\s*their last drawn monthly compensation was \{\{\s*salary\s*\}\}\s*\(\{\{\s*salary_words\s*\}\}\)\.\s*/gi,
        ''
      )
      .replace(
        /\s*at a monthly salary of \{\{\s*salary\s*\}\}\s*\(\{\{\s*salary_words\s*\}\}\),?/gi,
        ''
      )
      .replace(/\n{3,}/g, '\n\n');
  }

  const replacements: Record<string, string> = {
    name: ctx.name.trim() || '[Name]',
    emp_code: ctx.empCode?.trim() || 'N/A',
    position: ctx.position.trim() || '[Position]',
    department: ctx.department.trim() || '[Department]',
    joining_date: joiningFormatted,
    salary: salaryFormatted,
    salary_words: salaryWords,
    issue_date: issueFormatted,
    company_name: ctx.companyName.trim() || 'POWERSOFT360',
    signer_name: ctx.signerName.trim() || DEFAULT_HR_SIGNER.signerName,
    signer_title: ctx.signerTitle.trim() || DEFAULT_HR_SIGNER.signerTitle,
  };

  return source.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (match, key) => {
    const normalized = String(key).toLowerCase();
    return normalized in replacements ? replacements[normalized] : match;
  });
}

/**
 * Splits letter text at the first standalone line of four or more dashes (----).
 * Text after ---- prints below the company signature.
 */
export function splitLetterBodyAtAcceptance(bodyText: string): {
  bodyAboveSignature: string;
  acceptanceBelowSignature: string;
} {
  const lines = (bodyText || '').split(/\r?\n/);
  const sepIndex = lines.findIndex((line) => /^-{4,}$/.test(line.trim()));
  if (sepIndex === -1) {
    return {
      bodyAboveSignature: (bodyText || '').trim(),
      acceptanceBelowSignature: '',
    };
  }
  const above = lines.slice(0, sepIndex).join('\n').trimEnd();
  const below = lines.slice(sepIndex + 1).join('\n').trimStart();
  return {
    bodyAboveSignature: above,
    acceptanceBelowSignature: below,
  };
}

export function getLetterTypeMeta(type: HrLetterType) {
  return HR_LETTER_TYPES.find((t) => t.key === type) || HR_LETTER_TYPES[0];
}

export function normalizePersonName(name: string): string {
  return (name || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function buildDefaultLogoSvgMarkup(tagline: string): string {
  const safeTag = (tagline || 'Innovation to move forward!')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 330 68" width="660" height="136">
    <rect x="2" y="6" width="44" height="48" rx="8" fill="#0f172a" />
    <text x="24" y="42" text-anchor="middle" fill="#ffffff" font-family="Arial, Helvetica, sans-serif" font-weight="800" font-size="35">P</text>
    <text x="52" y="45" fill="#0f172a" font-family="Arial, Helvetica, sans-serif" font-weight="700" font-size="33" letter-spacing="-0.8">owersoft</text>
    <g transform="translate(216, 4)">
      <path d="M 46 8 A 24 24 0 1 1 20 50" fill="none" stroke="#0284c7" stroke-width="2.5" stroke-linecap="round" />
      <polygon points="46,2 53,10 42,12" fill="#0284c7" />
      <text x="4" y="41" fill="#0284c7" font-family="Arial, Helvetica, sans-serif" font-weight="700" font-size="29" letter-spacing="-1">360</text>
    </g>
    <text x="54" y="63" fill="#64748b" font-family="Arial, Helvetica, sans-serif" font-weight="500" font-size="11.5">${safeTag}</text>
  </svg>`;
}

async function rasterizeImageDataUrl(
  src: string | undefined,
  maxWidthMm: number,
  maxHeightMm: number
): Promise<{ dataUrl: string; widthMm: number; heightMm: number } | null> {
  if (typeof document === 'undefined' || !src?.trim()) return null;

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const natW = img.naturalWidth || 200;
        const natH = img.naturalHeight || 80;
        const scale = 2;
        const canvas = document.createElement('canvas');
        canvas.width = natW * scale;
        canvas.height = natH * scale;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const pngUrl = canvas.toDataURL('image/png');
        const ratio = natW / natH;
        let widthMm = maxHeightMm * ratio;
        let heightMm = maxHeightMm;
        if (widthMm > maxWidthMm) {
          widthMm = maxWidthMm;
          heightMm = maxWidthMm / ratio;
        }
        resolve({
          dataUrl: pngUrl,
          widthMm,
          heightMm,
        });
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

async function rasterizeLogoToPng(
  branding: CompanyBranding
): Promise<{ dataUrl: string; widthMm: number; heightMm: number } | null> {
  return rasterizeImageDataUrl(branding.logoDataUrl || DEFAULT_COMPANY_LOGO_URL, 68, 14);
}

export async function downloadHrLetterPdf(
  letter: HrLetter,
  brandingInput?: CompanyBranding
): Promise<void> {
  const branding = brandingInput || loadCompanyBranding();
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const marginX = 18;
  const contentWidth = pageWidth - marginX * 2;

  const [logo, signatureImg, stampImg] = await Promise.all([
    rasterizeLogoToPng(branding),
    letter.showDigitalSignature !== false && letter.signatureDataUrl
      ? rasterizeImageDataUrl(letter.signatureDataUrl, 48, 14)
      : Promise.resolve(null),
    letter.showCompanyStamp !== false && letter.stampDataUrl
      ? rasterizeImageDataUrl(letter.stampDataUrl, 63.5, 31.75)
      : Promise.resolve(null),
  ]);

  const headerEmail = (branding.letterEmail || branding.email || '').trim();

  const renderLetterheadHeader = () => {
    let headerBottomY = 16;
    if (logo) {
      pdf.addImage(logo.dataUrl, 'PNG', marginX, 12, logo.widthMm, logo.heightMm);
      headerBottomY = Math.max(headerBottomY, 12 + logo.heightMm);
    } else {
      pdf.setFont('helvetica', 'bold');
      pdf.setFontSize(16);
      pdf.setTextColor(15, 23, 42);
      pdf.text(branding.companyName || 'POWERSOFT360', marginX, 18);
      if (branding.tagline) {
        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(8.5);
        pdf.setTextColor(100, 116, 139);
        pdf.text(branding.tagline, marginX, 23);
      }
      headerBottomY = 26;
    }

    // Company contact details on right
    const rightLines = [
      [branding.addressLine1, branding.addressLine2, branding.addressLine3]
        .map((s) => (s || '').trim())
        .filter(Boolean)
        .join(', '),
      branding.phone ? `Tel: ${branding.phone}` : '',
      [headerEmail, branding.website].filter(Boolean).join('  |  '),
      branding.taxId ? `Tax ID: ${branding.taxId}` : '',
    ].filter(Boolean);

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8);
    pdf.setTextColor(71, 85, 105);
    let ry = 14;
    for (const line of rightLines) {
      const wrapped = pdf.splitTextToSize(line, 92);
      for (const wLine of wrapped) {
        pdf.text(wLine, pageWidth - marginX, ry, { align: 'right' });
        ry += 3.8;
      }
    }

    const lineY = Math.max(headerBottomY + 4, ry + 2);
    pdf.setDrawColor(15, 23, 42);
    pdf.setLineWidth(0.6);
    pdf.line(marginX, lineY, pageWidth - marginX, lineY);
    pdf.setDrawColor(2, 132, 199);
    pdf.setLineWidth(0.35);
    pdf.line(marginX, lineY + 1.1, marginX + 46, lineY + 1.1);
    return lineY + 8;
  };

  let y = renderLetterheadHeader();

  const ensureSpace = (neededMm: number) => {
    if (y + neededMm > pageHeight - 20) {
      pdf.addPage();
      y = 20;
    }
  };

  // Reference number & Issue date
  pdf.setFont('courier', 'bold');
  pdf.setFontSize(9.5);
  pdf.setTextColor(15, 23, 42);
  pdf.text(`Ref: ${letter.letterNumber}`, marginX, y);

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9.5);
  pdf.setTextColor(51, 65, 85);
  pdf.text(`Date: ${formatDmySlash(letter.issueDate)}`, pageWidth - marginX, y, {
    align: 'right',
  });
  y += 9;

  // Title
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(13.5);
  pdf.setTextColor(15, 23, 42);
  pdf.text(letter.letterTitle, pageWidth / 2, y, { align: 'center' });
  const titleWidth = pdf.getTextWidth(letter.letterTitle);
  pdf.setDrawColor(203, 213, 225);
  pdf.setLineWidth(0.35);
  pdf.line((pageWidth - titleWidth) / 2, y + 1.8, (pageWidth + titleWidth) / 2, y + 1.8);
  y += 9;

  // Particulars summary grid
  const showSalary = hasPrintableSalary(letter);
  const salaryVal = letter.monthlySalary ?? 0;
  const particulars = [
    { label: letter.letterType === 'offer' ? 'Candidate Name' : 'Employee Name', value: letter.empCode ? `${letter.recipientName} (${letter.empCode})` : letter.recipientName },
    { label: 'Position', value: letter.position },
    { label: 'Department', value: letter.department },
    { label: 'Joining Date', value: formatDmySlash(letter.joiningDate) },
    ...(showSalary
      ? [{ label: 'Monthly Salary', value: `${formatPkrAmount(salaryVal)} — ${letter.salaryInWords || pkrSalaryInWords(salaryVal)}` }]
      : []),
  ];

  pdf.setFillColor(248, 250, 252);
  pdf.setDrawColor(226, 232, 240);
  pdf.setLineWidth(0.3);

  // Measure particulars height first
  let boxHeight = 5;
  const measuredParticulars = particulars.map((p) => {
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8.5);
    const wrappedVal = pdf.splitTextToSize(p.value, contentWidth - 40);
    const h = Math.max(5.2, wrappedVal.length * 4.2 + 1.2);
    boxHeight += h;
    return { ...p, wrappedVal, h };
  });
  boxHeight += 2;

  ensureSpace(boxHeight + 6);
  pdf.roundedRect(marginX, y, contentWidth, boxHeight, 1.5, 1.5, 'FD');

  let py = y + 5.5;
  for (const row of measuredParticulars) {
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8.5);
    pdf.setTextColor(100, 116, 139);
    pdf.text(`${row.label}:`, marginX + 4, py);

    pdf.setFont('helvetica', 'bold');
    pdf.setTextColor(15, 23, 42);
    row.wrappedVal.forEach((line: string, idx: number) => {
      pdf.text(line, marginX + 38, py + idx * 4.2);
    });
    py += row.h;
  }
  y += boxHeight + 8;

  // Helper to render multi-paragraph text block cleanly
  const renderTextBlock = (text: string, fontSize = 10, lineStep = 5.1) => {
    const paragraphs = text.split(/\r?\n/);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(fontSize);
    pdf.setTextColor(30, 41, 59);

    for (const para of paragraphs) {
      if (para.trim() === '') {
        y += lineStep * 0.7;
        continue;
      }
      const wrappedLines = pdf.splitTextToSize(para, contentWidth);
      for (const wLine of wrappedLines) {
        ensureSpace(lineStep + 2);
        pdf.text(wLine, marginX, y);
        y += lineStep;
      }
    }
  };

  // Main letter body (above ----)
  renderTextBlock(letter.bodyAboveSignature, 10, 5.1);

  // Company Signature & Stamp Block
  const sigAreaNeeded = stampImg
    ? Math.max(46, Math.ceil(stampImg.heightMm + 16))
    : signatureImg
    ? 44
    : 34;
  ensureSpace(sigAreaNeeded);
  y += 8;
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9.5);
  pdf.setTextColor(71, 85, 105);
  pdf.text(`For ${branding.companyName || 'POWERSOFT360'},`, marginX, y);
  const sigBlockTopY = y + 3;

  if (signatureImg) {
    pdf.addImage(
      signatureImg.dataUrl,
      'PNG',
      marginX,
      sigBlockTopY,
      signatureImg.widthMm,
      signatureImg.heightMm
    );
  }

  if (stampImg) {
    pdf.addImage(
      stampImg.dataUrl,
      'PNG',
      marginX + 66,
      sigBlockTopY - 1,
      stampImg.widthMm,
      stampImg.heightMm
    );
  }

  y = sigBlockTopY + (signatureImg ? Math.max(14, signatureImg.heightMm + 1.5) : 12);

  pdf.setDrawColor(100, 116, 139);
  pdf.setLineWidth(0.35);
  pdf.line(marginX, y, marginX + 58, y);
  y += 4.8;

  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(10);
  pdf.setTextColor(15, 23, 42);
  pdf.text(letter.signerName, marginX, y);
  y += 4.5;

  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9);
  pdf.setTextColor(71, 85, 105);
  pdf.text(letter.signerTitle, marginX, y);
  y += stampImg ? Math.max(6, sigBlockTopY + stampImg.heightMm - y + 3) : 6;

  // Acceptance below signature (from after ----)
  if (letter.acceptanceBelowSignature && letter.acceptanceBelowSignature.trim()) {
    ensureSpace(30);
    y += 5;
    pdf.setDrawColor(203, 213, 225);
    pdf.setLineWidth(0.35);
    pdf.line(marginX, y, pageWidth - marginX, y);
    y += 7;
    renderTextBlock(letter.acceptanceBelowSignature, 9.5, 4.9);
  }

  // Page footers across all pages
  const totalPages = pdf.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    pdf.setPage(p);
    pdf.setDrawColor(226, 232, 240);
    pdf.setLineWidth(0.25);
    pdf.line(marginX, pageHeight - 14, pageWidth - marginX, pageHeight - 14);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7.5);
    pdf.setTextColor(100, 116, 139);
    pdf.text(
      `${branding.companyName || 'POWERSOFT360'}  ·  Official HR Letter (${letter.letterNumber})`,
      marginX,
      pageHeight - 9.5
    );
    pdf.text(`Page ${p} of ${totalPages}`, pageWidth - marginX, pageHeight - 9.5, {
      align: 'right',
    });
  }

  const safeSlug = letter.recipientName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'letter';
  pdf.save(`${letter.letterNumber}-${safeSlug}.pdf`);
}
