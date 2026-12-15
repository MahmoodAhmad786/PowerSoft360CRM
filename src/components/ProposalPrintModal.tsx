import React from 'react';
import {
  Agreement,
  CompanyBankAccount,
  CompanyProfile,
  InvoiceBankAccountInfo,
  Proposal,
  ProposalLineItem,
  ProposalRevisionSnapshot,
} from '../types/cms';
import {
  BrandingToolbarPanel,
  cleanAddressLines,
  formatDmySlash,
  numberToWords,
  PowersoftLogo,
  useCompanyBranding,
} from './PrintTemplates';
import {
  downloadProposalOrAgreementPdf,
  resolvePrintableInvoiceBankAccounts,
} from '../utils/invoicePdf';

type ProposalPrintModalProps =
  | {
      mode: 'proposal';
      proposal: Proposal;
      revisionSnapshot?: ProposalRevisionSnapshot;
      bankAccounts?: CompanyBankAccount[];
      companyProfile?: CompanyProfile | null;
      onClose: () => void;
    }
  | {
      mode: 'agreement';
      agreement: Agreement;
      bankAccounts?: CompanyBankAccount[];
      companyProfile?: CompanyProfile | null;
      onClose: () => void;
    };

function fmtAmount(n: number): string {
  return (Number(n) || 0).toLocaleString('en-PK', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function initialsFromName(name: string): string {
  const parts = (name || 'C').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] || ''}${parts[1][0] || ''}`.toUpperCase();
}

export const ProposalPrintModal: React.FC<ProposalPrintModalProps> = (props) => {
  const [branding, setBranding] = useCompanyBranding(props.companyProfile);

  const isAgreement = props.mode === 'agreement';
  const agreement = isAgreement ? props.agreement : null;
  const proposal = !isAgreement ? props.proposal : null;
  const rev = !isAgreement ? props.revisionSnapshot : undefined;

  const docNumber = isAgreement
    ? agreement!.agreementNumber
    : proposal!.proposalNumber;
  const versionNum = isAgreement
    ? agreement!.proposalVersion
    : rev
    ? rev.version
    : proposal!.currentVersion;
  const proposalType = isAgreement
    ? agreement!.proposalType
    : rev
    ? rev.proposalType
    : proposal!.proposalType;
  const title = isAgreement
    ? agreement!.title
    : rev
    ? rev.title
    : proposal!.title;

  const docDate = isAgreement ? agreement!.agreementDate : proposal!.proposalDate;
  const secondaryDateLabel = isAgreement ? 'Effective Date' : 'Valid Until';
  const secondaryDateValue = isAgreement ? agreement!.effectiveDate : proposal!.validUntil;

  const customerName = isAgreement
    ? agreement!.customerName
    : rev
    ? rev.customerName
    : proposal!.customerName;
  const customerAddress = isAgreement
    ? agreement!.customerAddress
    : proposal!.customerAddress;
  const customerEmail = isAgreement ? agreement!.customerEmail : proposal!.customerEmail;
  const customerPhone = isAgreement ? agreement!.customerPhone : proposal!.customerPhone;
  const contactPerson = isAgreement
    ? agreement!.contactPerson
    : rev
    ? rev.contactPerson
    : proposal!.contactPerson;
  const contactDesignation = isAgreement
    ? agreement!.contactDesignation
    : rev
    ? rev.contactDesignation
    : proposal!.contactDesignation;
  const customerLogoUrl = isAgreement
    ? agreement!.customerLogoUrl
    : proposal!.customerLogoUrl;
  const existingProjectName = isAgreement
    ? agreement!.existingProjectName
    : proposal!.existingProjectName;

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
  const deploymentTimeframe = isAgreement
    ? agreement!.deploymentTimeframe
    : rev
    ? rev.deploymentTimeframe
    : proposal!.deploymentTimeframe;
  const estimatedStartDate = !isAgreement ? proposal!.estimatedStartDate : undefined;
  const estimatedGoLiveDate = !isAgreement ? proposal!.estimatedGoLiveDate : undefined;

  const lineItems: ProposalLineItem[] = isAgreement
    ? agreement!.lineItems
    : rev
    ? rev.lineItems
    : proposal!.lineItems;
  const subtotal = isAgreement
    ? agreement!.subtotal
    : rev
    ? rev.subtotal
    : proposal!.subtotal;
  const gstEnabled = isAgreement
    ? agreement!.gstEnabled
    : rev
    ? rev.gstEnabled
    : proposal!.gstEnabled;
  const gstRate = isAgreement
    ? agreement!.gstRate
    : rev
    ? rev.gstRate
    : proposal!.gstRate;
  const gstAmount = isAgreement
    ? agreement!.gstAmount
    : rev
    ? rev.gstAmount
    : proposal!.gstAmount;
  const whtEnabled = isAgreement
    ? agreement!.whtEnabled
    : rev
    ? rev.whtEnabled
    : proposal!.whtEnabled;
  const whtRate = isAgreement
    ? agreement!.whtRate
    : rev
    ? rev.whtRate
    : proposal!.whtRate;
  const whtAmount = isAgreement
    ? agreement!.whtAmount
    : rev
    ? rev.whtAmount
    : proposal!.whtAmount;
  const whtMode = (isAgreement
    ? agreement!.whtMode
    : rev
    ? rev.whtMode
    : proposal!.whtMode) === 'Add'
    ? 'Add'
    : 'Deduct';
  const totalAmount = isAgreement
    ? agreement!.totalAmount
    : rev
    ? rev.totalAmount
    : proposal!.totalAmount;

  const paymentTerms = isAgreement
    ? agreement!.paymentTerms
    : rev
    ? rev.paymentTerms
    : proposal!.paymentTerms;
  const termsAndConditions = isAgreement
    ? agreement!.termsAndConditions
    : rev
    ? rev.termsAndConditions
    : proposal!.termsAndConditions;
  const legalClauses = isAgreement ? agreement!.legalClauses : '';
  const showBankAccounts = isAgreement
    ? agreement!.showBankAccounts
    : proposal!.showBankAccounts;
  const paymentBankAccounts: InvoiceBankAccountInfo[] = resolvePrintableInvoiceBankAccounts(
    {
      showBankAccounts,
      paymentBankAccounts: isAgreement
        ? agreement!.paymentBankAccounts
        : proposal!.paymentBankAccounts,
    },
    props.bankAccounts || []
  );

  const companyAddressStr = cleanAddressLines(branding);

  return (
    <div className="print-modal-root fixed inset-0 z-50 bg-slate-950/70 overflow-y-auto print:static print:bg-white print:overflow-visible">
      <BrandingToolbarPanel
        branding={branding}
        onChange={setBranding}
        companyProfile={props.companyProfile}
        title={
          isAgreement
            ? `Agreement Document · ${docNumber}`
            : `Proposal Document · ${docNumber} (v${versionNum})`
        }
        countLabel={
          isAgreement
            ? `Converted from ${agreement!.proposalNumber} · ${customerName}`
            : rev
            ? `Historical Revision v${rev.version} · Saved ${rev.savedAtIso.slice(0, 10)}`
            : `${proposalType} · ${customerName}`
        }
        onSavePdf={() =>
          isAgreement
            ? downloadProposalOrAgreementPdf({
                mode: 'agreement',
                agreement: agreement!,
                bankAccounts: props.bankAccounts,
                branding,
              })
            : downloadProposalOrAgreementPdf({
                mode: 'proposal',
                proposal: proposal!,
                revisionSnapshot: rev,
                bankAccounts: props.bankAccounts,
                branding,
              })
        }
        onClose={props.onClose}
      />

      <div className="py-8 px-4 print:p-0">
        <div className="max-w-[820px] mx-auto bg-white text-slate-900 shadow-xl print:shadow-none print:max-w-none p-8 sm:p-10 space-y-6 border border-slate-200 print:border-0">
          {/* Dual-Logo Letterhead: Company Left + Customer Right */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 pb-6 border-b-2 border-slate-900">
            <div className="space-y-1.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Service Provider
              </div>
              <PowersoftLogo branding={branding} compact />
              <div className="text-xs font-semibold text-slate-800 pt-1">
                {branding.companyName}
              </div>
              {companyAddressStr && (
                <div className="text-[11px] text-slate-600 leading-snug max-w-xs">
                  {companyAddressStr}
                </div>
              )}
              <div className="text-[11px] text-slate-500 font-mono tabular-nums space-x-2">
                {branding.phone && <span>Tel: {branding.phone}</span>}
                {branding.email && <span>· {branding.email}</span>}
              </div>
            </div>

            <div className="sm:text-right flex flex-col sm:items-end space-y-1.5">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Prepared For (Client Organization)
              </div>
              <div className="flex items-center gap-3 sm:flex-row-reverse">
                {customerLogoUrl ? (
                  <img
                    src={customerLogoUrl}
                    alt={customerName}
                    referrerPolicy="no-referrer"
                    className="h-14 max-w-[140px] w-auto object-contain border border-slate-200 rounded p-1 bg-white"
                  />
                ) : (
                  <div className="h-12 w-12 rounded-lg bg-slate-100 border border-slate-300 flex items-center justify-center font-bold text-sm text-slate-700 shrink-0">
                    {initialsFromName(customerName)}
                  </div>
                )}
                <div className="min-w-0">
                  <div className="text-base font-bold text-slate-900 leading-tight">
                    {customerName}
                  </div>
                  <div className="text-xs font-medium text-slate-700 mt-0.5">
                    Attn: {contactPerson}
                    {contactDesignation ? ` · ${contactDesignation}` : ''}
                  </div>
                </div>
              </div>
              {customerAddress && (
                <div className="text-[11px] text-slate-600 leading-snug max-w-xs">
                  {customerAddress}
                </div>
              )}
              {(customerPhone || customerEmail) && (
                <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                  {[customerPhone, customerEmail].filter(Boolean).join(' · ')}
                </div>
              )}
            </div>
          </div>

          {/* Document Banner */}
          <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1">
              <div className="text-[11px] font-bold uppercase tracking-widest text-indigo-700">
                {isAgreement
                  ? 'Formal Software & Implementation Agreement'
                  : `Technical & Commercial Proposal · ${proposalType}`}
              </div>
              <h1 className="text-lg font-bold text-slate-900 leading-snug">{title}</h1>
              {existingProjectName && (
                <div className="text-xs text-slate-600">
                  Extending Existing Application: <span className="font-semibold text-slate-900">{existingProjectName}</span>
                </div>
              )}
            </div>
            <div className="text-right text-xs space-y-1 font-mono tabular-nums shrink-0">
              <div>
                <span className="text-slate-500">{isAgreement ? 'Agreement #' : 'Proposal #'}: </span>
                <span className="font-bold text-slate-900">{docNumber}</span>
              </div>
              <div>
                <span className="text-slate-500">Revision: </span>
                <span className="font-semibold">v{versionNum}</span>
                {isAgreement && <span className="text-slate-500"> (from {agreement!.proposalNumber})</span>}
              </div>
              <div>
                <span className="text-slate-500">Date: </span>
                <span>{formatDmySlash(docDate)}</span>
              </div>
              <div>
                <span className="text-slate-500">{secondaryDateLabel}: </span>
                <span>{formatDmySlash(secondaryDateValue)}</span>
              </div>
            </div>
          </div>

          {/* Timeframe Bar */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 border border-slate-200 rounded-lg px-4 py-3 text-xs">
            <div>
              <div className="text-[10px] uppercase tracking-wider text-slate-500">Solution Track</div>
              <div className="font-semibold text-slate-900 mt-0.5">{proposalType}</div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-slate-500">Deployment Timeframe</div>
              <div className="font-semibold text-slate-900 mt-0.5">{deploymentTimeframe}</div>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wider text-slate-500">
                {isAgreement ? 'Agreement Status' : 'Schedule Window'}
              </div>
              <div className="font-semibold text-slate-900 mt-0.5 font-mono tabular-nums">
                {isAgreement
                  ? agreement!.status
                  : estimatedStartDate || estimatedGoLiveDate
                  ? `${estimatedStartDate ? formatDmySlash(estimatedStartDate) : 'TBD'} → ${
                      estimatedGoLiveDate ? formatDmySlash(estimatedGoLiveDate) : 'TBD'
                    }`
                  : 'Upon Approval'}
              </div>
            </div>
          </div>

          {/* Scope & Deliverables */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 text-xs">
            <div className="space-y-1.5">
              <div className="text-xs font-bold uppercase tracking-wider text-slate-700 border-b border-slate-200 pb-1">
                Executive Scope Summary
              </div>
              <div className="text-slate-700 leading-relaxed whitespace-pre-line">
                {scopeSummary || 'Scope summary provided in commercial schedule.'}
              </div>
            </div>
            <div className="space-y-1.5">
              <div className="text-xs font-bold uppercase tracking-wider text-slate-700 border-b border-slate-200 pb-1">
                Key Deliverables
              </div>
              <div className="text-slate-700 leading-relaxed whitespace-pre-line">
                {deliverables || 'Deliverables per line items below.'}
              </div>
            </div>
          </div>

          {/* Pricing Line Items */}
          <div className="space-y-2">
            <div className="text-xs font-bold uppercase tracking-wider text-slate-700">
              Commercial Schedule & Pricing Breakdown (PKR)
            </div>
            <table className="w-full text-left border-collapse border border-slate-300 text-xs">
              <thead>
                <tr className="bg-slate-100 border-b border-slate-300 text-slate-700">
                  <th className="py-2 px-3 w-10">#</th>
                  <th className="py-2 px-3">Deliverable / Module</th>
                  <th className="py-2 px-3 text-right w-16">Qty</th>
                  <th className="py-2 px-3 text-right w-32">Unit Price</th>
                  <th className="py-2 px-3 text-right w-36">Line Total (PKR)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {lineItems.map((li, idx) => (
                  <tr key={li.id || idx}>
                    <td className="py-2.5 px-3 font-mono text-slate-500">{idx + 1}</td>
                    <td className="py-2.5 px-3">
                      <div className="font-semibold text-slate-900">{li.title}</div>
                      {li.description && (
                        <div className="text-[11px] text-slate-500 mt-0.5">{li.description}</div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">{li.qty}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {fmtAmount(li.unitPrice)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold">
                      {fmtAmount(li.total)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {/* Totals & Words */}
            <div className="flex flex-col sm:flex-row justify-between items-start gap-4 pt-2">
              <div className="text-xs text-slate-600 max-w-md">
                <span className="font-semibold text-slate-800">Amount in Words: </span>
                <span>PKR {numberToWords(totalAmount)} Only</span>
              </div>
              <div className="w-full sm:w-72 border border-slate-300 rounded text-xs divide-y divide-slate-200">
                <div className="flex justify-between px-3 py-1.5">
                  <span className="text-slate-600">Subtotal</span>
                  <span className="font-mono tabular-nums font-medium">PKR {fmtAmount(subtotal)}</span>
                </div>
                {gstEnabled && (
                  <div className="flex justify-between px-3 py-1.5">
                    <span className="text-slate-600">GST ({gstRate}%)</span>
                    <span className="font-mono tabular-nums">+ PKR {fmtAmount(gstAmount)}</span>
                  </div>
                )}
                {whtEnabled && (
                  <div className="flex justify-between px-3 py-1.5">
                    <span className="text-slate-600">
                      WHT ({whtRate}% · {whtMode})
                    </span>
                    <span className="font-mono tabular-nums">
                      {whtMode === 'Add' ? '+' : '-'} PKR {fmtAmount(whtAmount)}
                    </span>
                  </div>
                )}
                <div className="flex justify-between px-3 py-2 bg-slate-900 text-white font-bold">
                  <span>{isAgreement ? 'Total Contract Value' : 'Net Proposal Total'}</span>
                  <span className="font-mono tabular-nums">PKR {fmtAmount(totalAmount)}</span>
                </div>
              </div>
            </div>
          </div>

          {/* Payment Terms & Bank Details */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 text-xs pt-2">
            <div className="space-y-1.5">
              <div className="font-bold uppercase tracking-wider text-slate-700 border-b border-slate-200 pb-1">
                Payment Terms Schedule
              </div>
              <div className="text-slate-700 leading-relaxed whitespace-pre-line">
                {paymentTerms}
              </div>
            </div>
            <div className="space-y-1.5">
              <div className="font-bold uppercase tracking-wider text-slate-700 border-b border-slate-200 pb-1">
                Terms & Conditions
              </div>
              <div className="text-slate-700 leading-relaxed whitespace-pre-line">
                {termsAndConditions}
              </div>
            </div>
          </div>

          {paymentBankAccounts.length > 0 && (
            <div className="border border-slate-200 rounded-lg p-3.5 bg-slate-50/70 space-y-2 text-xs">
              <div className="font-bold uppercase tracking-wider text-slate-700 text-[11px]">
                Remittance Bank Account Details
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {paymentBankAccounts.map((ba) => (
                  <div key={ba.id} className="space-y-0.5 text-[11px]">
                    <div className="font-semibold text-slate-900">{ba.bankName}</div>
                    <div className="text-slate-700">Title: {ba.accountTitle}</div>
                    <div className="font-mono tabular-nums text-slate-800">
                      A/C: {ba.accountNumber}
                    </div>
                    {ba.iban && (
                      <div className="font-mono tabular-nums text-slate-600">IBAN: {ba.iban}</div>
                    )}
                    {ba.branchName && <div className="text-slate-500">{ba.branchName}</div>}
                  </div>
                ))}
              </div>
            </div>
          )}

          {isAgreement && legalClauses && (
            <div className="space-y-1.5 text-xs pt-1">
              <div className="font-bold uppercase tracking-wider text-slate-700 border-b border-slate-200 pb-1">
                Agreement Legal Terms & Covenants
              </div>
              <div className="text-slate-700 leading-relaxed whitespace-pre-line">{legalClauses}</div>
            </div>
          )}

          {/* Dual Signature Block */}
          <div className="grid grid-cols-2 gap-10 pt-8 mt-4 border-t border-slate-200 text-xs">
            <div className="space-y-10">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                For {branding.companyName}
              </div>
              <div className="border-t border-slate-400 pt-2">
                <div className="font-bold text-slate-900">
                  {isAgreement ? agreement!.companySignerName : branding.companyName}
                </div>
                <div className="text-slate-600">
                  {isAgreement ? agreement!.companySignerTitle : 'Authorized Signatory'}
                </div>
                <div className="text-[11px] text-slate-400 mt-1">Date & Stamp: ___________________</div>
              </div>
            </div>

            <div className="space-y-10">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Accepted & Approved By ({customerName})
              </div>
              <div className="border-t border-slate-400 pt-2">
                <div className="font-bold text-slate-900">
                  {isAgreement ? agreement!.clientSignerName : contactPerson}
                </div>
                <div className="text-slate-600">
                  {(isAgreement ? agreement!.clientSignerDesignation : contactDesignation) ||
                    'Authorized Representative'}
                </div>
                <div className="text-[11px] text-slate-400 mt-1">Date & Stamp: ___________________</div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
