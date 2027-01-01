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

describe('Send for Evaluation — who are the approvers', () => {
  const { BidOpeningAuthorization } = jest.requireActual('../bid-opening-authorizers/entities/bid-opening-authorization.entity');
  const { BidOpeningAuthorizedUser } = jest.requireActual('../bid-opening-authorizers/entities/bid-opening-authorized-user.entity');
  const { MaterialRequisitionParticipant } = jest.requireActual('../material-requisition/entities/material-requisition-participant.entity');
  const { User } = jest.requireActual('../user/entity/user.entity');

  function serviceWith(o: { authorization?: any; authorizers?: any[]; mrApprovers?: any[]; users?: any[] }) {
    const userQuery: any = { ids: [] as string[] };
    const qb: any = {
      where: jest.fn((_: string, p: any) => { userQuery.ids = p.ids; return qb; }),
      andWhere: jest.fn(() => qb),
      getMany: jest.fn(async () => (o.users ?? []).filter((u) => userQuery.ids.includes(u.id))),
    };
    const authorizedFind = jest.fn(async () => o.authorizers ?? []);
    const repos = new Map<any, any>([
      [BidOpeningAuthorization, { findOne: jest.fn(async () => o.authorization ?? null) }],
      [BidOpeningAuthorizedUser, { find: authorizedFind }],
      [MaterialRequisitionParticipant, { find: jest.fn(async () => o.mrApprovers ?? []) }],
      [User, { createQueryBuilder: () => qb }],
    ]);
    const service = new RfqBidService({} as any, {} as any, { getRepository: (e: any) => repos.get(e) } as any, {} as any, {} as any, {} as any, {} as any);
    return { service, authorizedFind };
  }
  const user = (id: string, email: string) => ({ id, email, first_name: id.toUpperCase(), last_name: '' });

  it('emails the project\'s internal Bid Opening Authorizers (valid today) and the requisition approvers, once each', async () => {
    const { service, authorizedFind } = serviceWith({
      authorization: { id: 'a1', validFrom: '2026-01-01', validUntil: null },
      authorizers: [
        { userId: 'u1', validFrom: '2026-01-01', validUntil: null },
        { userId: 'u2', validFrom: '2999-01-01', validUntil: null }, // not valid yet
        { userId: 'u3', validFrom: '2026-01-01', validUntil: '2026-02-01' }, // expired
      ],
      mrApprovers: [{ userId: 'u4' }, { userId: 'u1' }],
      users: [user('u1', 'one@x.com'), user('u2', 'two@x.com'), user('u3', 'three@x.com'), user('u4', 'four@x.com')],
    });
    const out = await service.approversOf('o1', { projectId: 'p1', requisitions: [{ requisitionId: 'mr1' }] } as any);
    expect(out.map((u) => u.email).sort()).toEqual(['four@x.com', 'one@x.com']);
    // Only active, internal authorizers are read.
    expect(authorizedFind).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ authorizationId: 'a1', status: 'ACTIVE', userType: 'INTERNAL' }),
    }));
  });

  it('finds the project authorizers even when the RFQ has no material requisition', async () => {
    const { service } = serviceWith({
      authorization: { id: 'a1', validFrom: '2026-01-01', validUntil: null },
      authorizers: [{ userId: 'u1', validFrom: '2026-01-01', validUntil: null }],
      users: [user('u1', 'one@x.com')],
    });
    expect((await service.approversOf('o1', { projectId: 'p1', requisitions: [] } as any)).map((u) => u.email)).toEqual(['one@x.com']);
  });

  it('no authorization valid today and no requisition approver: nobody', async () => {
    const { service } = serviceWith({ authorization: { id: 'a1', validFrom: '2026-01-01', validUntil: '2026-01-31' }, users: [user('u1', 'one@x.com')] });
    expect(await service.approversOf('o1', { projectId: 'p1', requisitions: [] } as any)).toEqual([]);
  });
});
