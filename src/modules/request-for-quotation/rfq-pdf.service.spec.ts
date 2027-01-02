import { RfqPdfService } from './rfq-pdf.service';
import { RfqBidType } from './enums/rfq.enums';
import { RfqResponseDto } from './dto/rfq-response.dto';

const item = { id: 'i1', lineNumber: 1, itemCode: 'M-1', description: 'Pipe', uom: 'M', mrNumber: '0002', rfqQuantity: 5 };
const response = {
  id: 'rv1', vendorId: 'v1', vendorName: 'Acme', vendorEmail: 'a@x.com', status: 'RESPONDED', emailStatus: 'SENT',
  respondedAt: new Date(), quotedCurrency: 'AED', quotedTotal: 55, quotedTotalUsd: 15, bidCount: 1, notToBidCount: 0,
  acknowledgement: null, otherCharges: [{ id: 'c', sequence: 1, title: 'Freight', amount: 5 }],
  quotes: [{ rfqItemId: 'i1', bidStatus: 'BID', unitPrice: 10, totalPrice: 50, exchangeRate: 0.27, totalPriceUsd: 13.5, deliveryDuration: '4 weeks', remarks: null }],
  checklist: [], complianceAnswers: [], qualificationDocuments: [],
  deviations: [{ id: 'd', category: 'COMMERCIAL', sequence: 1, clauseNo: '9', rfqRequirement: '30 days', vendorDeviation: false, justification: '45 days' }],
};
const rfq = {
  rfqNumber: 'RFQ/0007', revisionNo: 2, status: 'ISSUED', subject: 'Request for Quotation for Pipes', projectCode: '0003',
  projectName: 'Refinery', clientName: null, bidClosingDate: '2026-12-01', sealedBid: false, ndaScope: 'TECHNICAL',
  requisitions: [], trackingId: null, issuedAt: new Date(), contactName: 'Buyer', items: [item], documents: [], compliances: [],
  vendors: [response], responses: [response], permissions: { viewer: 'BUYER' },
} as unknown as RfqResponseDto;

describe('RfqPdfService', () => {
  const service = new RfqPdfService();

  it('renders a PDF with the package and each vendor response', async () => {
    const pdf = await service.render(rfq, 'Demo Co');
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(5000);
  });

  it('names the file after the RFQ number, revision and document type, without unsafe characters', () => {
    expect(service.fileName(rfq)).toBe('RFQ-0007-Rev2-Full-RFQ.pdf');
    expect(service.fileName(rfq, 'Gulf Steel', 'quotation')).toBe('RFQ-0007-Rev2-Vendor-Quotation-Gulf-Steel.pdf');
    expect(service.bidFileName(rfq, 'Gulf Steel', RfqBidType.TECHNICAL)).toBe('RFQ-0007-Rev2-Technical-Bid-Gulf-Steel.pdf');
    expect(service.fileName(rfq, null, 'full', RfqBidType.COMMERCIAL)).toBe('RFQ-0007-Rev2-Full-RFQ-Commercial-Bid.pdf');
  });

  it("one bid of a two-part RFQ (the vendor's Technical / Commercial Bid PDF): Technical has no prices, Commercial no technical offer", () => {
    const vendorRfq = { ...rfq, ndaScope: null, sealedBid: null, permissions: { viewer: 'VENDOR' } } as unknown as RfqResponseDto;
    const technical = JSON.stringify(service.definition(vendorRfq, 'Demo Co', { part: RfqBidType.TECHNICAL }).content);
    expect(technical).toContain('TECHNICAL BID');
    expect(technical).toContain('Schedule of Items (Unpriced)');
    expect(technical).not.toContain('Quoted Currency');
    const commercial = JSON.stringify(service.definition(vendorRfq, 'Demo Co', { part: RfqBidType.COMMERCIAL }).content);
    expect(commercial).toContain('COMMERCIAL BID');
    expect(commercial).toContain('Quoted Currency');
    expect(RfqPdfService.scopeOf({ type: RfqBidType.COMMERCIAL })).toEqual({ prices: true, technical: false, commercial: true });
  });

  /** All text of a document definition, flattened. */
  const textOf = (node: unknown): string => {
    if (node == null) return '';
    if (typeof node === 'string') return node;
    if (Array.isArray(node)) return node.map(textOf).join(' ');
    if (typeof node === 'object') return Object.entries(node as Record<string, unknown>)
      .filter(([k]) => ['text', 'stack', 'columns', 'table', 'body', 'content'].includes(k)).map(([, v]) => textOf(v)).join(' ');
    return '';
  };

  it('never shows the Sealed Bid or RFQ Type on a vendor copy; the buyer copy keeps them', () => {
    const sealed = { ...rfq, sealedBid: true, ndaScope: 'TECHNICAL_AND_COMMERCIAL' } as unknown as RfqResponseDto;
    const buyer = textOf(service.definition(sealed, 'Demo Co').content);
    expect(buyer).toContain('Sealed Bid');
    expect(buyer).toContain('Type of Bid');
    for (const def of [
      service.definition(sealed, 'Demo Co', { vendorCopy: true }),
      service.definition({ ...sealed, permissions: { viewer: 'VENDOR' } } as unknown as RfqResponseDto, 'Demo Co'),
    ]) {
      const text = textOf(def.content);
      expect(text).not.toContain('Sealed Bid');
      expect(text).not.toContain('Type of Bid');
      expect(text).not.toContain('Technical and Commercial');
    }
  });

  it('Vendor Quotation Only leaves out the RFQ package and keeps the quotation sections in order', () => {
    const text = textOf(service.definition(rfq, 'Demo Co', { content: 'quotation' }).content);
    expect(text).not.toContain('Instructions to Bidders');
    expect(text).not.toContain('Scope of Supply');
    const order = ['RFQ Letter', 'Commercial Terms', 'Price Schedule', 'Vendor Documents', 'Vendor Technical Documents', 'Compliance', 'Technical Deviations', 'Checklist'];
    const at = order.map((h) => text.indexOf(h));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it('a Technical bid PDF has no prices and no commercial part; a Commercial bid PDF has prices', () => {
    const bid = { bidNumber: 'BID02-0000001-T', submittedAt: new Date(), priced: false };
    const technical = textOf(service.definition(rfq, 'Demo Co', { vendorCopy: true, bid: { ...bid, type: RfqBidType.TECHNICAL } }).content);
    expect(technical).toContain('BID02-0000001-T');
    expect(technical).not.toContain('Unit Price');
    expect(technical).not.toContain('Commercial Terms');
    expect(technical).not.toContain('Commercial Deviations');
    const commercial = textOf(service.definition(rfq, 'Demo Co', { vendorCopy: true, bid: { ...bid, type: RfqBidType.COMMERCIAL, priced: true } }).content);
    expect(commercial).toContain('Unit Price');
    expect(commercial).toContain('Commercial Terms');
    expect(commercial).not.toContain('Vendor Technical Documents');
  });
});
