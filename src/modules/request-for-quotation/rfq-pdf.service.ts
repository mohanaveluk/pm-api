import { Injectable } from '@nestjs/common';
import type { Content, ContextPageSize, TableCell, TDocumentDefinitions } from 'pdfmake/interfaces';
import {
  RfqBidStatus, RfqBidType, RfqDeviationCategory, RfqDocumentSection, RfqEmailStatus, RfqNdaScope, RfqStatus, RfqVendorStatus,
} from './enums/rfq.enums';
import { RfqDocumentResponseDto, RfqResponseDto, RfqVendorResponseDetailDto } from './dto/rfq-response.dto';

// pdfmake's server build is CommonJS; its fonts ship base64-encoded in vfs_fonts.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const PdfPrinter = require('pdfmake');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const vfsModule = require('pdfmake/build/vfs_fonts.js');
const vfs: Record<string, string> = vfsModule.pdfMake?.vfs ?? vfsModule;
const font = (file: string) => Buffer.from(vfs[file], 'base64');

const printer = new PdfPrinter({
  Roboto: {
    normal: font('Roboto-Regular.ttf'),
    bold: font('Roboto-Medium.ttf'),
    italics: font('Roboto-Italic.ttf'),
    bolditalics: font('Roboto-MediumItalic.ttf'),
  },
});

// Same blues as the web app and the emails.
const COLOR = {
  primary: '#1565c0',
  text: '#1b2433',
  muted: '#6f87a3',
  border: '#c9d6e3',
  headBg: '#e8f1fc',
  zebra: '#f7f9fc',
  yes: '#2e7d32',
  no: '#b26a00',
};

const STATUS_LABELS: Record<RfqStatus, string> = {
  [RfqStatus.DRAFT]: 'Draft',
  [RfqStatus.ISSUED]: 'Issued',
  [RfqStatus.ACKNOWLEDGED]: 'Acknowledged',
  [RfqStatus.DECLINED]: 'Declined',
  [RfqStatus.QUOTED]: 'Response Submitted',
  [RfqStatus.SUPERSEDED]: 'Superseded',
  [RfqStatus.COMPLETED]: 'Completed',
  [RfqStatus.APPROVED]: 'Approved',
  [RfqStatus.CANCELLED]: 'Cancelled',
};

const VENDOR_STATUS_LABELS: Record<RfqVendorStatus, string> = {
  [RfqVendorStatus.INVITED]: 'Not sent',
  [RfqVendorStatus.ISSUED]: 'Awaiting acknowledgement',
  [RfqVendorStatus.ACKNOWLEDGED]: 'Acknowledged',
  [RfqVendorStatus.DECLINED]: 'Declined',
  [RfqVendorStatus.RESPONDED]: 'Response submitted',
};

const EMAIL_STATUS_LABELS: Record<RfqEmailStatus, string> = {
  [RfqEmailStatus.NOT_SENT]: 'Not sent',
  [RfqEmailStatus.PENDING]: 'Sending',
  [RfqEmailStatus.SENT]: 'Sent',
  [RfqEmailStatus.FAILED]: 'Failed',
};

const NDA_LABELS: Record<RfqNdaScope, string> = {
  [RfqNdaScope.TECHNICAL]: 'Technical',
  [RfqNdaScope.COMMERCIAL]: 'Commercial',
  [RfqNdaScope.TECHNICAL_AND_COMMERCIAL]: 'Technical and Commercial',
  [RfqNdaScope.BUDGETARY]: 'Budgetary',
};

const SECTION_LABELS: Record<RfqDocumentSection, string> = {
  [RfqDocumentSection.TERMS_AND_CONDITIONS]: 'Terms and Conditions',
  [RfqDocumentSection.NON_DISCLOSURE_AGREEMENT]: 'Non-Disclosure Agreement',
  [RfqDocumentSection.INSTRUCTIONS_TO_BIDDERS]: 'Instructions to Bidders',
  [RfqDocumentSection.SCOPE_ASSOCIATED]: 'Scope — Associated Documents',
  [RfqDocumentSection.TECHNICAL_SPECIFICATION]: 'Technical Specifications',
  [RfqDocumentSection.DRAWING_DATASHEET]: 'Drawings & Datasheets',
  [RfqDocumentSection.MATERIAL_LIST]: 'Material List',
  [RfqDocumentSection.VENDOR_QUALIFICATION]: 'Vendor Documents',
  [RfqDocumentSection.ACKNOWLEDGEMENT]: 'Acknowledgement',
  [RfqDocumentSection.VENDOR_TECHNICAL]: 'Vendor Technical Documents',
};

const SCOPE: Array<[keyof RfqResponseDto, string]> = [
  ['scopeDescription', 'Description of Items / Services'],
  ['scopeQuantityNotes', 'Quantity & Unit of Measurement'],
  ['deliveryLocation', 'Delivery Location'],
  ['deliverySchedule', 'Delivery Schedule'],
];
const TECHNICAL: Array<[keyof RfqResponseDto, string]> = [
  ['materialGradeStandards', 'Material Grade & Standards'],
  ['designConditions', 'Design Conditions'],
  ['dimensionalRequirements', 'Dimensional Requirements'],
  ['applicableCodes', 'Applicable Codes'],
  ['qualityRequirements', 'Quality Requirements'],
  ['regulatoryCompliance', 'Regulatory Compliance'],
  ['inspectionTesting', 'Inspection & Testing'],
  ['documentationRequirements', 'Documentation Requirements'],
];
const COMMERCIAL: Array<[keyof RfqResponseDto, string]> = [
  ['pricingFormat', 'Pricing Format'],
  ['incoterms', 'Incoterms'],
  ['paymentTerms', 'Payment Terms'],
  ['taxesDuties', 'Taxes & Duties'],
  ['warranty', 'Warranty Terms'],
  ['liquidatedDamages', 'Liquidated Damages (LD)'],
  ['performanceGuarantee', 'Performance Guarantee'],
  ['insuranceRequirements', 'Insurance Requirements'],
  ['packingMarking', 'Packing & Marking'],
  ['commercialDocumentation', 'Documentation'],
];

/** The vendor's Commercial Terms: the same fields plus its remarks. */
const VENDOR_COMMERCIAL: Array<[string, string]> = [...COMMERCIAL.map(([k, l]) => [String(k), l] as [string, string]), ['remarks', 'Remarks']];

const dash = (v: unknown): string => (v === null || v === undefined || v === '' ? '—' : String(v));
const num = (v: number | null | undefined, digits = 2): string =>
  v == null ? '—' : new Intl.NumberFormat('en-US', { minimumFractionDigits: digits, maximumFractionDigits: Math.max(digits, 4) }).format(v);
const qty = (v: number | null | undefined): string =>
  v == null ? '—' : new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 }).format(v);
const yesNo = (v: boolean | null | undefined): Content =>
  v == null ? { text: 'Not answered', color: COLOR.muted, italics: true } : { text: v ? 'Yes' : 'No', color: v ? COLOR.yes : COLOR.no, bold: true };

function day(v: string | Date | null | undefined): string {
  if (!v) return '—';
  const iso = v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10);
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return String(v);
  return new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, d)));
}

function dateTime(v: string | Date | null | undefined): string {
  if (!v) return '—';
  const d = v instanceof Date ? v : new Date(v);
  if (Number.isNaN(d.getTime())) return String(v);
  return `${new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }).format(d)} UTC`;
}

/** A bordered grid table with a tinted header row. */
function grid(widths: Array<string | number>, head: string[], rows: TableCell[][], empty = 'None.'): Content {
  const header: TableCell[] = head.map((h) => ({ text: h, style: 'th' }));
  const body: TableCell[][] = rows.length
    ? rows
    : [[{ text: empty, colSpan: head.length, color: COLOR.muted, italics: true, alignment: 'center' }, ...head.slice(1).map(() => '')]];
  return {
    table: { headerRows: 1, widths, dontBreakRows: true, body: [header, ...body] },
    layout: {
      hLineColor: () => COLOR.border,
      vLineColor: () => COLOR.border,
      fillColor: (row: number) => (row === 0 ? COLOR.headBg : row % 2 === 0 ? COLOR.zebra : null),
      paddingTop: () => 4,
      paddingBottom: () => 4,
      paddingLeft: () => 5,
      paddingRight: () => 5,
    },
    margin: [0, 0, 0, 10],
  };
}

/** Label / value pairs in two columns. */
function facts(pairs: Array<[string, Content | string]>): Content {
  const rows: TableCell[][] = [];
  for (let i = 0; i < pairs.length; i += 2) {
    const cell = (p?: [string, Content | string]): TableCell[] => p
      ? [{ text: p[0], style: 'label' }, typeof p[1] === 'string' ? { text: p[1] } : p[1]]
      : ['', ''];
    rows.push([...cell(pairs[i]), ...cell(pairs[i + 1])]);
  }
  return {
    table: { widths: [95, '*', 95, '*'], body: rows },
    layout: {
      hLineColor: () => COLOR.border,
      vLineColor: () => COLOR.border,
      fillColor: (_r: number, _n: unknown, col: number) => (col % 2 === 0 ? COLOR.zebra : null),
      paddingTop: () => 4,
      paddingBottom: () => 4,
      paddingLeft: () => 5,
      paddingRight: () => 5,
    },
    margin: [0, 0, 0, 10],
  };
}

/** A section heading; with `orientation` it starts a new page in that orientation. */
function heading(n: number, title: string, orientation?: 'portrait' | 'landscape'): Content {
  return {
    text: `${n}. ${title}`,
    style: 'h2',
    margin: [0, 12, 0, 6],
    ...(orientation ? { pageBreak: 'before' as const, pageOrientation: orientation } : {}),
  };
}

function textBlocks(rfq: RfqResponseDto, fields: Array<[keyof RfqResponseDto, string]>): Content[] {
  return fields.map(([key, label]) => ({
    stack: [
      { text: label, style: 'label', margin: [0, 0, 0, 2] },
      { text: dash(rfq[key] as string | null), margin: [0, 0, 0, 8] },
    ],
    unbreakable: true,
  }));
}

function documentRows(docs: RfqDocumentResponseDto[]): TableCell[][] {
  return docs.map((d, i) => [
    { text: String(i + 1), alignment: 'center' },
    { text: SECTION_LABELS[d.section] ?? d.section },
    { text: d.documentName, link: d.documentUrl, color: COLOR.primary, decoration: 'underline' },
    { text: dash(d.fileName) },
    { text: d.sourceMrNumber ? `From ${d.sourceMrNumber}` : d.vendorDocumentId ? 'Vendor Master' : 'Uploaded' },
  ]);
}

/**
 * An RFQ revision as a PDF: the buyer's package (letter, instructions, scope,
 * technical, commercial, items, documents), the vendors (buyer only), and one
 * section per vendor response — a vendor's copy holds only its own response.
 * Built with pdfmake (no browser needed).
 */
/** What the PDF holds: the whole RFQ package with the quotation(s), or the vendor quotation only. */
export type RfqPdfContent = 'full' | 'quotation';

/** One bid record of a vendor submission (Bids): only that part of the submission is printed. */
export interface RfqPdfBid { type: RfqBidType; bidNumber: string; submittedAt: Date; priced: boolean }

/**
 * vendorCopy: the buyer's copy for the one vendor left in the RFQ (addressed to it, no vendor table).
 * content: 'quotation' leaves out the buyer's package (instructions, scope, specifications, items, documents).
 * bid: a bid record's PDF — the RFQ reference and that vendor's submission for that bid type only.
 * part: one bid of a two-part RFQ's submission (the vendor's Technical or Commercial Bid) — same scope as a bid record.
 */
export interface RfqPdfOptions { vendorCopy?: boolean; content?: RfqPdfContent; bid?: RfqPdfBid; part?: RfqBidType }

/** Which parts of a vendor's submission are printed. */
interface ResponseScope { prices: boolean; technical: boolean; commercial: boolean }
const WHOLE_RESPONSE: ResponseScope = { prices: true, technical: true, commercial: true };

const BID_TYPE_LABELS: Record<RfqBidType, string> = {
  [RfqBidType.TECHNICAL]: 'Technical Bid (Unpriced)',
  [RfqBidType.COMMERCIAL]: 'Commercial Bid (Priced)',
  [RfqBidType.BUDGETARY]: 'Budgetary Bid (Priced)',
};

/** Title of one bid of a two-part RFQ (what the vendor sees on its screen too). */
const PART_TITLES: Partial<Record<RfqBidType, string>> = {
  [RfqBidType.TECHNICAL]: 'TECHNICAL BID',
  [RfqBidType.COMMERCIAL]: 'COMMERCIAL BID',
};

@Injectable()
export class RfqPdfService {
  async render(rfq: RfqResponseDto, organizationName: string | null, options: RfqPdfOptions = {}): Promise<Buffer> {
    const doc = printer.createPdfKitDocument(this.definition(rfq, organizationName, options));
    return new Promise<Buffer>((resolve, reject) => {
      const chunks: Buffer[] = [];
      doc.on('data', (c: Buffer) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
      doc.end();
    });
  }

  /**
   * "RFQ02-0000001-Rev0-Full-RFQ.pdf" / "RFQ02-0000001-Rev0-Vendor-Quotation.pdf", with the vendor
   * when the copy is for one: "RFQ02-0000001-Rev0-Vendor-Quotation-Gulf-Steel.pdf". Never the RFQ type or sealing.
   */
  fileName(rfq: Pick<RfqResponseDto, 'rfqNumber' | 'revisionNo'>, vendorName?: string | null, content: RfqPdfContent = 'full', part?: RfqBidType | null): string {
    const vendor = vendorName ? `-${RfqPdfService.safe(vendorName).slice(0, 60)}` : '';
    const kind = content === 'quotation' ? 'Vendor-Quotation' : 'Full-RFQ';
    const bid = part === RfqBidType.TECHNICAL ? '-Technical-Bid' : part === RfqBidType.COMMERCIAL ? '-Commercial-Bid' : '';
    return `${RfqPdfService.safe(rfq.rfqNumber)}-Rev${rfq.revisionNo}-${kind}${bid}${vendor}.pdf`;
  }

  /** "RFQ02-0000001-Rev1-Technical-Bid-Gulf-Steel.pdf" — internal (Bids) only. */
  bidFileName(rfq: Pick<RfqResponseDto, 'rfqNumber' | 'revisionNo'>, vendorName: string, type: RfqBidType): string {
    const kind = type === RfqBidType.TECHNICAL ? 'Technical-Bid' : type === RfqBidType.BUDGETARY ? 'Budgetary-Bid' : 'Commercial-Bid';
    return `${RfqPdfService.safe(rfq.rfqNumber)}-Rev${rfq.revisionNo}-${kind}-${RfqPdfService.safe(vendorName).slice(0, 60)}.pdf`;
  }

  private static safe(s: string): string {
    return s.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  }

  /** The parts of a submission a bid record covers: Technical — no prices, no commercial terms; Commercial — no technical offer. */
  static scopeOf(bid?: Pick<RfqPdfBid, 'type'>): ResponseScope {
    if (!bid) return WHOLE_RESPONSE;
    if (bid.type === RfqBidType.TECHNICAL) return { prices: false, technical: true, commercial: false };
    if (bid.type === RfqBidType.COMMERCIAL) return { prices: true, technical: false, commercial: true };
    return WHOLE_RESPONSE;
  }

  definition(rfq: RfqResponseDto, organizationName: string | null, options: RfqPdfOptions = {}): TDocumentDefinitions {
    const items = rfq.items.slice().sort((a, b) => a.lineNumber - b.lineNumber);
    const requirement = new Map(rfq.compliances.map((c) => [c.id, c]));
    // A vendor's own copy, or the buyer's copy for one vendor: addressed to that vendor, no vendor table.
    const vendorView = rfq.permissions?.viewer === 'VENDOR' || !!options.vendorCopy;
    // What a vendor may hold never shows the sealing or the RFQ type (a bid PDF is internal).
    const confidential = rfq.permissions?.viewer === 'VENDOR' || (!!options.vendorCopy && !options.bid);
    // The vendor quotation only (and a bid record): no instructions, scope, specifications, items or documents.
    const quotationOnly = options.content === 'quotation' || !!options.bid;
    const scope = RfqPdfService.scopeOf(options.bid ?? (options.part ? { type: options.part } : undefined));
    let n = 0;

    const content: Content[] = [
      // ── Title ──
      {
        columns: [
          {
            stack: [
              { text: organizationName ?? '', style: 'org' },
              { text: options.bid ? BID_TYPE_LABELS[options.bid.type].toUpperCase() : options.part ? PART_TITLES[options.part] : quotationOnly ? 'VENDOR QUOTATION' : 'REQUEST FOR QUOTATION', style: 'title' },
              { text: rfq.subject ?? '', style: 'subtitle' },
            ],
          },
          {
            width: 170,
            stack: [
              { text: `RFQ No. ${rfq.rfqNumber}`, style: 'rfqNo', alignment: 'right' },
              { text: `Revision ${rfq.revisionNo}`, alignment: 'right', color: COLOR.muted },
              { text: STATUS_LABELS[rfq.status] ?? rfq.status, alignment: 'right', bold: true, color: COLOR.primary, margin: [0, 4, 0, 0] },
            ],
          },
        ],
        margin: [0, 0, 0, 6],
      },
      { canvas: [{ type: 'line', x1: 0, y1: 0, x2: 515, y2: 0, lineWidth: 1.5, lineColor: COLOR.primary }], margin: [0, 0, 0, 10] },

      // ── 1. RFQ Letter ──
      heading(++n, 'RFQ Letter'),
      facts([
        ['Issue Date', rfq.issuedAt ? dateTime(rfq.issuedAt) : day(rfq.issueDate)],
        ['Bid Closing Date', { text: day(rfq.bidClosingDate), bold: true }],
        ['Project', [rfq.projectCode, rfq.projectName].filter(Boolean).join(' — ') || '—'],
        ['Client', dash(rfq.clientName)],
        ['Material Requisitions', rfq.requisitions.map((r) => r.mrNumber).join(', ') || '—'],
        ['Tracking ID', dash(rfq.trackingId)],
        ...(confidential ? [] : [
          ['Sealed Bid', rfq.sealedBid ? 'Yes' : 'No'],
          ['Type of Bid', rfq.ndaScope ? NDA_LABELS[rfq.ndaScope] : '—'],
        ] as Array<[string, string]>),
        ...(options.bid ? [
          ['Bid Submission No.', { text: options.bid.bidNumber, bold: true }],
          ['Bid Type', BID_TYPE_LABELS[options.bid.type]],
          ['Bid Submitted', dateTime(options.bid.submittedAt)],
        ] as Array<[string, Content | string]> : []),
        ['Contact Person', [rfq.contactName, rfq.contactEmail, rfq.contactPhone].filter(Boolean).join('\n') || '—'],
        ['Vendors', vendorView ? '1' : String(rfq.vendors.length)],
      ]),
      ...(vendorView && rfq.vendors[0]
        ? [{
          stack: [
            { text: 'To', style: 'label' },
            { text: rfq.vendors[0].vendorName, bold: true },
            ...(rfq.vendors[0].vendorAddress ? [{ text: rfq.vendors[0].vendorAddress, color: COLOR.muted }] : []),
          ],
          margin: [0, 0, 0, 8],
        } as Content]
        : []),
      { text: [{ text: 'Subject: ', bold: true }, dash(rfq.subject)], margin: [0, 0, 0, 6] },
      ...(quotationOnly ? [] : [{ text: dash(rfq.content), margin: [0, 0, 0, 6] } as Content]),
    ];

    if (!quotationOnly) content.push(
      // ── 2. Instructions ──
      heading(++n, 'Instructions to Bidders'),
      { text: dash(rfq.instructionsToBidders) },

      // ── 3–5. Scope, technical, commercial ──
      heading(++n, 'Scope of Supply / Work'),
      ...textBlocks(rfq, SCOPE),
      heading(++n, 'Technical Specifications'),
      ...textBlocks(rfq, TECHNICAL),
      // Commercial Terms are the vendor's (RFQ-COM-001) and print with its response; an RFQ written
      // before then may still carry the buyer's terms.
      ...(COMMERCIAL.some(([k]) => rfq[k]) ? [heading(++n, 'Commercial Terms'), ...textBlocks(rfq, COMMERCIAL)] : []),

      // ── 6. Items ──
      heading(++n, 'Price Schedule — Items'),
      grid(
        [24, 60, '*', 40, 60, 60],
        ['#', 'Item Code', 'Description', 'UOM', 'Source', 'RFQ Qty'],
        items.map((i) => [
          { text: String(i.lineNumber), alignment: 'center' },
          { text: i.itemCode },
          { text: i.description },
          { text: dash(i.uom) },
          { text: i.mrNumber ?? 'Material Master' },
          { text: qty(i.rfqQuantity), alignment: 'right' },
        ]),
        'No items.',
      ),

      // ── Vendor qualification ──
      ...(rfq.additionalQualificationRequirements
        ? [heading(++n, 'Additional Qualification Documents'), { text: rfq.additionalQualificationRequirements, margin: [0, 0, 0, 8] } as Content]
        : []),

      // ── 7. Documents ──
      heading(++n, 'Documents'),
      grid([22, 110, '*', 120, 75], ['#', 'Section', 'Document', 'File', 'Source'], documentRows(rfq.documents), 'No documents.'),
    );

    // ── 8. Vendors (the buyer's view) ──
    if (!vendorView && !quotationOnly) {
      content.push(heading(++n, 'Vendors'));
      content.push(grid([22, '*', 80, 70, 80, 80], ['#', 'Vendor', 'Status', 'Email', 'Responded', 'Total'],
        rfq.vendors.map((v, i): TableCell[] => [
          { text: String(i + 1), alignment: 'center' },
          { stack: [{ text: v.vendorName }, ...(v.vendorEmail ? [{ text: v.vendorEmail, color: COLOR.muted, fontSize: 7 }] : [])] },
          { text: VENDOR_STATUS_LABELS[v.status] ?? v.status },
          { text: EMAIL_STATUS_LABELS[v.emailStatus] ?? v.emailStatus },
          { text: v.respondedAt ? dateTime(v.respondedAt) : '—' },
          { text: v.quotedTotal != null ? `${num(v.quotedTotal)}${v.quotedCurrency ? ` ${v.quotedCurrency}` : ''}` : '—', alignment: 'right' },
        ]), 'No vendors.'));
    }

    // ── One section per vendor response ──
    for (const r of rfq.responses) {
      if (r.status === RfqVendorStatus.INVITED) continue;
      content.push(...this.responseSection(++n, r, items, requirement, scope));
    }
    if (quotationOnly && !rfq.responses.some((r) => r.status !== RfqVendorStatus.INVITED)) {
      content.push({ text: 'No quotation has been submitted yet.', italics: true, color: COLOR.muted, margin: [0, 10, 0, 0] });
    }

    const generated = dateTime(new Date());
    return {
      pageSize: 'A4',
      pageMargins: [40, 40, 40, 50],
      info: { title: `RFQ ${rfq.rfqNumber} Rev ${rfq.revisionNo}`, subject: rfq.subject ?? 'Request for Quotation', creator: 'Project Management' },
      defaultStyle: { font: 'Roboto', fontSize: 8.5, color: COLOR.text, lineHeight: 1.2 },
      styles: {
        org: { fontSize: 9, color: COLOR.muted, bold: true },
        title: { fontSize: 18, bold: true, color: COLOR.primary, margin: [0, 2, 0, 2] },
        subtitle: { fontSize: 10, color: COLOR.text },
        rfqNo: { fontSize: 12, bold: true, color: COLOR.text },
        h2: { fontSize: 11.5, bold: true, color: COLOR.primary },
        h3: { fontSize: 9.5, bold: true, color: COLOR.text, margin: [0, 2, 0, 4] },
        th: { bold: true, fontSize: 8, color: COLOR.text, alignment: 'center' },
        label: { fontSize: 7.5, bold: true, color: COLOR.muted },
      },
      footer: (current: number, total: number, _size: ContextPageSize): Content => ({
        columns: [
          { width: '*', text: `RFQ ${rfq.rfqNumber} · Rev ${rfq.revisionNo}${rfq.trackingId ? ` · ${rfq.trackingId}` : ''}`, color: COLOR.muted, fontSize: 7 },
          { width: 'auto', text: `Generated ${generated}`, color: COLOR.muted, fontSize: 7, alignment: 'center', margin: [12, 0, 12, 0] },
          { width: 60, text: `Page ${current} of ${total}`, color: COLOR.muted, fontSize: 7, alignment: 'right' },
        ],
        margin: [40, 18, 40, 0],
      }),
      content,
    };
  }

  /**
   * One vendor's quotation, in the order of the quotation screen: RFQ letter (acknowledgement and
   * summary), Commercial Terms, Price Schedule, Vendor Documents, Vendor Technical Documents,
   * Compliance, Deviations, Checklist. `scope` narrows it to one bid record: a Technical bid has no
   * prices and no commercial part; a Commercial bid has no technical part.
   */
  private responseSection(
    n: number, r: RfqVendorResponseDetailDto, items: RfqResponseDto['items'],
    requirements: Map<string, RfqResponseDto['compliances'][number]>, scope: ResponseScope = WHOLE_RESPONSE,
  ): Content[] {
    const currency = r.quotedCurrency ? ` (${r.quotedCurrency})` : '';
    const quotes = new Map(r.quotes.map((q) => [q.rfqItemId, q]));
    const ack = r.acknowledgement;
    const out: Content[] = [
      heading(n, `Quotation — ${r.vendorName}`, 'portrait'),
      facts([
        ['Status', VENDOR_STATUS_LABELS[r.status] ?? r.status],
        ['Submitted', r.respondedAt ? dateTime(r.respondedAt) : '—'],
        ['Participation', ack ? (ack.participate ? 'Yes' : 'No') : '—'],
        ['Will submit a quotation', ack ? (ack.willSubmitQuotation ? 'Yes' : 'No') : '—'],
        ['Contact Person', ack ? [ack.contactPerson, ack.email, ack.phone].filter(Boolean).join('\n') : '—'],
        ['Acknowledged', ack ? dateTime(ack.acknowledgedAt) : '—'],
        ['Lines bid', `${r.bidCount} of ${items.length}${r.notToBidCount ? ` (${r.notToBidCount} No Bid)` : ''}`],
        ...(scope.prices ? [['Quoted Currency', dash(r.quotedCurrency)]] as Array<[string, string]> : []),
      ]),
    ];

    // ── Commercial Terms ──
    if (scope.commercial) {
      out.push({ text: 'Commercial Terms', style: 'h3', margin: [0, 6, 0, 6] });
      out.push(...(r.commercialTerms && VENDOR_COMMERCIAL.some(([k]) => r.commercialTerms![k])
        ? VENDOR_COMMERCIAL.filter(([k]) => r.commercialTerms![k]).map(([k, label]) => ({
          stack: [{ text: label, style: 'label', margin: [0, 0, 0, 2] }, { text: r.commercialTerms![k]!, margin: [0, 0, 0, 8] }],
          unbreakable: true,
        }) as Content)
        : [{ text: 'No commercial terms entered.', italics: true, color: COLOR.muted, margin: [0, 0, 0, 10] } as Content]));
      if ((r.additionalTerms ?? []).length) {
        out.push({ text: 'Additional Terms', style: 'label', margin: [0, 6, 0, 4] });
        out.push(grid([30, 140, '*'], ['Sr. No.', 'Term Label', 'Actual Terms'],
          r.additionalTerms.map((t, i) => [{ text: String(i + 1), alignment: 'center' }, { text: t.label }, { text: t.terms }]), ''));
      }
    }

    // ── Price Schedule (landscape) — a Technical bid lists Bid / No Bid without prices ──
    out.push({ text: scope.prices ? 'Price Schedule' : 'Schedule of Items (Unpriced)', style: 'h3', pageBreak: 'before', pageOrientation: 'landscape' });
    if (scope.prices) {
      out.push(grid(
        [22, 58, '*', 30, 44, 52, 60, 66, 44, 62, 56, 80],
        ['#', 'Item Code', 'Description', 'UOM', 'RFQ Qty', 'Bid', `Unit Price${currency}`, `Total Price${currency}`,
          'Exch. Rate', 'Total (USD)', 'Delivery', 'Remarks'],
        items.map((i): TableCell[] => {
          const q = quotes.get(i.id);
          const notBid = q?.bidStatus === RfqBidStatus.NOT_TO_BID;
          return [
            { text: String(i.lineNumber), alignment: 'center' },
            { text: i.itemCode },
            { text: i.description },
            { text: dash(i.uom) },
            { text: qty(i.rfqQuantity), alignment: 'right' },
            bidCell(q?.bidStatus),
            { text: notBid ? '—' : num(q?.unitPrice), alignment: 'right' },
            { text: notBid ? '—' : num(q?.totalPrice), alignment: 'right' },
            { text: notBid || q?.exchangeRate == null ? '—' : num(q.exchangeRate, 2), alignment: 'right' },
            { text: notBid ? '—' : num(q?.totalPriceUsd), alignment: 'right' },
            { text: dash(q?.deliveryDuration) },
            { text: dash(q?.remarks) },
          ];
        }),
        'No items.',
      ));
      out.push({
        stack: [
          grid([22, 150, '*', 110], ['#', 'Other Charges', 'Charge Description', `Amount${currency}`],
            r.otherCharges.map((c, i) => [
              { text: String(i + 1), alignment: 'center' },
              { text: c.title },
              { text: dash(c.description) },
              { text: num(c.amount), alignment: 'right' },
            ]), 'No other charges.'),
          ...((r.optionalCharges ?? []).length ? [
            grid([22, 150, '*', 110], ['#', 'Optional Charges', 'Charge Description', `Amount${currency}`],
              (r.optionalCharges ?? []).map((c, i) => [
                { text: String(i + 1), alignment: 'center' },
                { text: c.title },
                { text: dash(c.description) },
                { text: num(c.amount), alignment: 'right' },
              ]), 'No optional charges.'),
          ] : []),
          {
            table: {
              widths: ['*', 130],
              body: [
                [{ text: `Quotation total${currency} — bid lines and other charges`, bold: true, alignment: 'right' },
                  { text: num(r.quotedTotal), bold: true, alignment: 'right' }],
                [{ text: 'Bid lines total (USD)', alignment: 'right', color: COLOR.muted },
                  { text: num(r.quotedTotalUsd), alignment: 'right', color: COLOR.muted }],
                ...(r.optionalChargesTotal != null ? [<TableCell[]>[
                  { text: `Optional charges total${currency} — not included in the quotation total`, alignment: 'right', italics: true },
                  { text: num(r.optionalChargesTotal), alignment: 'right', italics: true },
                ]] : []),
              ],
            },
            layout: 'noBorders',
            margin: [0, 0, 0, 10],
          },
        ],
        unbreakable: true,
      });
    } else {
      out.push(grid(
        [22, 70, '*', 40, 60, 60, 80, '*'],
        ['#', 'Item Code', 'Description', 'UOM', 'RFQ Qty', 'Bid', 'Delivery', 'Remarks'],
        items.map((i): TableCell[] => {
          const q = quotes.get(i.id);
          return [
            { text: String(i.lineNumber), alignment: 'center' },
            { text: i.itemCode },
            { text: i.description },
            { text: dash(i.uom) },
            { text: qty(i.rfqQuantity), alignment: 'right' },
            bidCell(q?.bidStatus),
            { text: dash(q?.deliveryDuration) },
            { text: dash(q?.remarks) },
          ];
        }),
        'No items.',
      ));
    }

    // ── Vendor Documents ──
    out.push({ text: 'Vendor Documents', style: 'h3', pageBreak: 'before', pageOrientation: 'portrait', margin: [0, 0, 0, 6] });
    out.push(grid([22, '*', 130, 80, 70], ['#', 'Document Title', 'File', 'Uploaded', 'Source'],
      r.qualificationDocuments.map((d, i) => [
        { text: String(i + 1), alignment: 'center' },
        { text: d.documentName, link: d.documentUrl, color: COLOR.primary, decoration: 'underline' },
        { text: dash(d.fileName) },
        { text: d.uploadedAt ? new Date(d.uploadedAt).toISOString().slice(0, 16).replace('T', ' ') : '—' },
        { text: d.vendorDocumentId ? 'Vendor Master' : 'Uploaded' },
      ]), 'No vendor documents.'));

    // ── Vendor Technical Documents ──
    if (scope.technical) {
      out.push({ text: 'Vendor Technical Documents', style: 'h3', margin: [0, 10, 0, 6] });
      out.push(grid([22, '*', 150, 80], ['#', 'Short Description', 'File', 'Uploaded'],
        (r.technicalDocuments ?? []).map((d, i) => [
          { text: String(i + 1), alignment: 'center' },
          { text: dash(d.shortDescription) },
          { text: d.fileName || 'Download', link: d.documentUrl, color: COLOR.primary, decoration: 'underline' },
          { text: d.uploadedAt ? new Date(d.uploadedAt).toISOString().slice(0, 16).replace('T', ' ') : '—' },
        ]), 'No technical documents.'));
    }

    // ── Compliance ──
    const answers = new Map(r.complianceAnswers.map((a) => [a.rfqComplianceId, a]));
    out.push({ text: 'Compliance', style: 'h3' });
    out.push(grid([28, '*', 120, 55, 110], ['Sr#', 'Requirement', 'Vendor Response', 'Compliant', 'Remarks'],
      [...requirements.values()].sort((a, b) => a.sequence - b.sequence).map((c, i): TableCell[] => {
        const a = answers.get(c.id);
        return [
          { text: String(i + 1), alignment: 'center' },
          { stack: [{ text: c.requirement }, ...(c.sourceMrNumber ? [{ text: `From ${c.sourceMrNumber}`, color: COLOR.muted, fontSize: 7 }] : [])] },
          { text: dash(a?.vendorResponse) },
          yesNo(a?.compliant),
          { text: dash(a?.remarks) },
        ];
      }), 'No compliance items.'));

    // ── Deviations ──
    const deviationSections = ([[RfqDeviationCategory.TECHNICAL, 'Technical Deviations'], [RfqDeviationCategory.COMMERCIAL, 'Commercial Deviations']] as const)
      .filter(([category]) => category === RfqDeviationCategory.TECHNICAL ? scope.technical : scope.commercial);
    for (const [category, title] of deviationSections) {
      out.push({ text: title, style: 'h3' });
      // Commercial deviations are taken against the RFQ's terms and conditions.
      const requirement = category === RfqDeviationCategory.COMMERCIAL ? 'Terms and Conditions' : 'RFQ Requirement';
      out.push(grid([28, 60, '*', 60, '*'], ['Sr#', 'Clause No.', requirement, 'Vendor Deviation', 'Justification'],
        r.deviations.filter((d) => d.category === category).map((d, i) => [
          { text: String(i + 1), alignment: 'center' },
          { text: d.clauseNo },
          { text: d.rfqRequirement },
          yesNo(d.vendorDeviation),
          { text: dash(d.justification) },
        ]), 'None.'));
    }

    // ── Checklist ──
    const checklistSections = ([['TECHNICAL', 'Checklist — Technical offer must include'], ['COMMERCIAL', 'Checklist — Commercial offer must include']] as const)
      .filter(([section]) => section === 'TECHNICAL' ? scope.technical : scope.commercial);
    for (const [section, title] of checklistSections) {
      const rows = r.checklist.filter((c) => c.section === section).sort((a, b) => a.sequence - b.sequence);
      out.push({ text: title, style: 'h3' });
      out.push(grid([22, '*', 70, '*'], ['#', 'Item', 'Included', 'Reason (if No)'],
        rows.map((c, i) => [{ text: String(i + 1), alignment: 'center' }, { text: c.label }, yesNo(c.provided), { text: dash(c.reason) }])));
    }
    return out;
  }
}

/** Bid / No Bid of a price-schedule line. */
function bidCell(status: RfqBidStatus | null | undefined): TableCell {
  if (!status) return { text: '—', color: COLOR.muted };
  const notBid = status === RfqBidStatus.NOT_TO_BID;
  return { text: notBid ? 'No Bid' : 'Bid', bold: true, color: notBid ? COLOR.no : COLOR.yes };
}
