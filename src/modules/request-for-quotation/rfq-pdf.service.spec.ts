import { RfqPdfService } from './rfq-pdf.service';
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

  it('names the file after the RFQ number and revision, without unsafe characters', () => {
    expect(service.fileName(rfq)).toBe('RFQ-RFQ-0007-Rev2.pdf');
  });
});
