import { RfqBidService } from './rfq-bid.service';
import { RfqBidRecordStatus, RfqBidType, RfqStatus } from './enums/rfq.enums';
import { rfqBidEvaluationSubject, rfqBidEvaluationTemplate } from 'src/shared/email/templates/rfq-issued-template';

const buyer = { userId: 'u1', email: 'buyer@x.com', name: 'Buyer One', role: 'ProcurementManager', isInternal: true };

describe('Bids — order and Send for Evaluation email', () => {
  it('lists a revision\'s bids by Vendor, then Bid No.', () => {
    const rec = (vendorName: string, bidNumber: string) => ({ vendorName, bidNumber }) as any;
    const out = RfqBidService.sorted([
      rec('Zenith', 'BID02-0000003-C'), rec('acme', 'BID02-0000010-C'), rec('Acme', 'BID02-0000010-T'), rec('Zenith', 'BID02-0000003-T'), rec('Acme', 'BID02-0000002'),
    ]);
    expect(out.map((r) => `${r.vendorName} ${r.bidNumber}`)).toEqual([
      'Acme BID02-0000002', 'acme BID02-0000010-C', 'Acme BID02-0000010-T', 'Zenith BID02-0000003-C', 'Zenith BID02-0000003-T',
    ]);
  });

  function setup(approvers: Array<{ name: string; email: string }>) {
    const bid = { id: 'b1', bidNumber: 'BID02-0000001-T', bidType: RfqBidType.TECHNICAL, priced: false, status: RfqBidRecordStatus.SUBMITTED,
      rfqId: 'r1', rfqVendorId: 'rv1', submittedAt: new Date('2026-12-20T10:00:00Z') };
    const rfq = { id: 'r1', organizationId: 'o1', rfqNumber: 'RFQ02-0000001', revisionNo: 1, status: RfqStatus.ISSUED, sealedBid: true,
      subject: 'Valves', trackingId: 'TRK-1', project: { code: 'PRJ-1', projectName: 'Harbour' }, client: null,
      requisitions: [{ requisitionId: 'mr1', mrNumber: 'MR02-0000001', sequence: 1 }],
      vendors: [{ id: 'rv1', vendor: { vendorName: 'Gulf Steel' } }] };
    const record = jest.fn();
    const notifier = { bidSentForEvaluation: jest.fn().mockResolvedValue({ sent: true }) };
    const service = new RfqBidService(
      { findOne: jest.fn().mockResolvedValue(bid) } as any,
      { findOne: jest.fn().mockResolvedValue(rfq) } as any,
      { transaction: jest.fn(async (fn: any) => fn({ update: jest.fn() })) } as any,
      {} as any,
      { assertBuyer: jest.fn() } as any,
      { record, sealedVendorIds: jest.fn() } as any,
      {} as any,
      { log: jest.fn(), warn: jest.fn() } as any,
      notifier as any,
    );
    jest.spyOn(service, 'approversOf').mockResolvedValue(approvers);
    jest.spyOn(service, 'detail').mockResolvedValue({} as any);
    return { service, notifier, record };
  }

  it('emails each internal approver (not the sender) once the bid is sent, and records who was emailed', async () => {
    const { service, notifier, record } = setup([{ name: 'Ann Approver', email: 'ann@x.com' }, { name: 'Buyer One', email: 'BUYER@x.com' }]);
    await service.sendForEvaluation('o1', 'b1', buyer as any);
    expect(notifier.bidSentForEvaluation).toHaveBeenCalledTimes(1);
    const [rfqId, data, to] = notifier.bidSentForEvaluation.mock.calls[0];
    expect(rfqId).toBe('r1');
    expect(to).toEqual({ name: 'Ann Approver', email: 'ann@x.com' });
    expect(data).toMatchObject({ bidNumber: 'BID02-0000001-T', bidType: 'Technical', vendorName: 'Gulf Steel', requisitions: ['MR02-0000001'] });
    expect(record.mock.calls[0][6]).toMatchObject({ step: 'SENT_FOR_EVALUATION', emailedTo: ['ann@x.com'] });
  });

  it('still sends the bid when there is no approver to email', async () => {
    const { service, notifier, record } = setup([]);
    await service.sendForEvaluation('o1', 'b1', buyer as any);
    expect(record).toHaveBeenCalled();
    expect(notifier.bidSentForEvaluation).not.toHaveBeenCalled();
  });

  it('the email template matches the RFQ emails, links to Bids and carries no prices', () => {
    const html = rfqBidEvaluationTemplate({
      recipientName: 'Ann <Approver>', rfqNumber: 'RFQ02-0000001', revisionNo: 1, subject: 'Valves', projectCode: 'PRJ-1', projectName: 'Harbour',
      clientName: null, requisitions: ['MR02-0000001'], vendorName: 'Gulf Steel', bidNumber: 'BID02-0000001-C', bidType: 'Commercial', priced: true,
      submittedAt: new Date(), sentBy: 'Buyer One', sentByEmail: 'buyer@x.com', sentAt: new Date(), trackingId: 'TRK-1',
      viewUrl: 'https://app.example/bids/r1',
    });
    expect(html).toContain('Bid Sent for Evaluation');
    expect(html).toContain('BID02-0000001-C');
    expect(html).toContain('https://app.example/bids/r1');
    expect(html).toContain('Ann &lt;Approver&gt;');
    expect(html).not.toMatch(/Unit Price|Total Price|Quotation total/);
    expect(rfqBidEvaluationSubject({ bidType: 'Technical', bidNumber: 'BID02-0000001-T', rfqNumber: 'RFQ02-0000001', revisionNo: 0 } as any))
      .toBe('Bid for evaluation: Technical bid BID02-0000001-T — RFQ RFQ02-0000001');
  });
});
