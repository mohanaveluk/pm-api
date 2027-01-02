import { ConflictException, ForbiddenException } from '@nestjs/common';
import { RfqBidService } from './rfq-bid.service';
import { RfqService } from './rfq.service';
import { RfqBid } from './entities/rfq-bid.entity';
import { RfqBidRecordStatus, RfqBidType, RfqNdaScope, RfqStatus, bidTypesFor, isPricedBid } from './enums/rfq.enums';

const buyer = { userId: 'u1', email: 'buyer@x.com', name: 'Buyer', role: 'ProcurementManager', isInternal: true };
const vendorActor = { userId: 'u2', email: 'v@x.com', name: 'Vendor', role: 'Vendor', isInternal: false };

describe('Bid records', () => {
  it('one vendor submission gives one record per bid type of the RFQ', () => {
    expect(bidTypesFor(RfqNdaScope.TECHNICAL_AND_COMMERCIAL)).toEqual([RfqBidType.TECHNICAL, RfqBidType.COMMERCIAL]);
    expect(bidTypesFor(RfqNdaScope.TECHNICAL)).toEqual([RfqBidType.TECHNICAL]);
    expect(bidTypesFor(RfqNdaScope.COMMERCIAL)).toEqual([RfqBidType.COMMERCIAL]);
    expect(bidTypesFor(RfqNdaScope.BUDGETARY)).toEqual([RfqBidType.BUDGETARY]);
    expect(bidTypesFor(null)).toEqual([RfqBidType.COMMERCIAL]);
    expect(isPricedBid(RfqBidType.TECHNICAL)).toBe(false);
    expect(isPricedBid(RfqBidType.COMMERCIAL)).toBe(true);
    expect(isPricedBid(RfqBidType.BUDGETARY)).toBe(true);
  });

  it('a Technical and Commercial pair shares its bid number (-T / -C)', () => {
    expect(RfqBidService.numberFor('BID02-0000001', RfqBidType.TECHNICAL, 2)).toBe('BID02-0000001-T');
    expect(RfqBidService.numberFor('BID02-0000001', RfqBidType.COMMERCIAL, 2)).toBe('BID02-0000001-C');
    expect(RfqBidService.numberFor('BID02-0000002', RfqBidType.BUDGETARY, 1)).toBe('BID02-0000002');
  });

  describe('recordSubmission', () => {
    const rfq: any = { id: 'r1', organizationId: 'o1', projectId: null, rfqNumber: 'RFQ02-0000001', revisionNo: 1, ndaScope: RfqNdaScope.TECHNICAL_AND_COMMERCIAL };
    const own: any = { id: 'rv1', vendorId: 'v1' };
    const service = new RfqBidService({} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any);

    it('creates a Technical (unpriced) and a Commercial (priced) record linked to the same submission and revision', async () => {
      const saved: any[] = [];
      const manager: any = {
        find: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
        create: (_: unknown, v: any) => v,
        save: jest.fn(async (_: unknown, v: any) => { saved.push(v); return v; }),
      };
      const rows = await service.recordSubmission(manager, rfq, own, new Date('2026-12-20'));
      expect(rows).toHaveLength(2);
      expect(saved.map((b) => [b.bidType, b.priced, b.rfqVendorId, b.rfqId])).toEqual([
        [RfqBidType.TECHNICAL, false, 'rv1', 'r1'],
        [RfqBidType.COMMERCIAL, true, 'rv1', 'r1'],
      ]);
      expect(saved[0].bidNumber.endsWith('-T')).toBe(true);
      expect(saved[1].bidNumber.endsWith('-C')).toBe(true);
    });

    it('an updated quotation re-stamps the same records and returns them to Submitted', async () => {
      const existing = [{ id: 'b1', submissionCount: 1, status: RfqBidRecordStatus.IN_EVALUATION }];
      const manager: any = { find: jest.fn().mockResolvedValue(existing), update: jest.fn(), save: jest.fn() };
      await service.recordSubmission(manager, rfq, own);
      expect(manager.save).not.toHaveBeenCalled();
      expect(manager.update).toHaveBeenCalledWith(RfqBid, { id: 'b1' }, expect.objectContaining({
        status: RfqBidRecordStatus.SUBMITTED, submissionCount: 2, sentForEvaluationAt: null,
      }));
    });
  });

  describe('stage and actions', () => {
    const bid = (type: RfqBidType, status = RfqBidRecordStatus.SUBMITTED): RfqBid =>
      ({ id: 'b', bidNumber: 'BID02-0000001', bidType: type, priced: isPricedBid(type), status, submittedAt: new Date(), submissionCount: 1, rfqVendorId: 'rv1', vendorId: 'v1' } as RfqBid);
    const live = { sealedBid: true, status: RfqStatus.ISSUED };

    it('Technical: Send for Evaluation without any bid opening, even on a sealed RFQ', () => {
      const r = RfqBidService.toRecord(bid(RfqBidType.TECHNICAL), live, undefined, { sealed: true, opening: 'NONE', buyer: true });
      expect(r.stage).toBe('TECHNICAL_REVIEW_PENDING');
      expect(r.canSendForEvaluation).toBe(true);
      expect(r.needsBidOpening).toBe(false);
      expect(r.canExportPdf).toBe(true);
    });

    it('sealed Commercial: Bid Opening first — no evaluation, no PDF, prices locked', () => {
      const r = RfqBidService.toRecord(bid(RfqBidType.COMMERCIAL), live, undefined, { sealed: true, opening: 'NONE', buyer: true });
      expect(r.stage).toBe('COMMERCIAL_SEALED');
      expect(r.needsBidOpening).toBe(true);
      expect(r.canSendForEvaluation).toBe(false);
      expect(r.canExportPdf).toBe(false);
      expect(RfqBidService.toRecord(bid(RfqBidType.COMMERCIAL), live, undefined, { sealed: true, opening: 'IN_PROGRESS', buyer: true }).stage)
        .toBe('BID_OPENING_IN_PROGRESS');
    });

    it('sealed Commercial after the 3-of-3 opening: Commercial Opened, then Send for Evaluation', () => {
      const r = RfqBidService.toRecord(bid(RfqBidType.COMMERCIAL), live, undefined, { sealed: false, opening: 'OPENED', buyer: true });
      expect(r.stage).toBe('COMMERCIAL_OPENED');
      expect(r.canSendForEvaluation).toBe(true);
    });

    it('non-sealed Commercial: Send for Evaluation directly', () => {
      const r = RfqBidService.toRecord(bid(RfqBidType.COMMERCIAL), { sealedBid: false, status: RfqStatus.ISSUED }, undefined, { sealed: false, opening: 'NONE', buyer: true });
      expect(r.stage).toBe('COMMERCIAL_EVALUATION_PENDING');
      expect(r.canSendForEvaluation).toBe(true);
      expect(r.needsBidOpening).toBe(false);
    });

    it('Budgetary: budgetary review', () => {
      expect(RfqBidService.toRecord(bid(RfqBidType.BUDGETARY), { sealedBid: false, status: RfqStatus.ISSUED }, undefined, { sealed: false, opening: 'NONE', buyer: true }).stage)
        .toBe('BUDGETARY_REVIEW_PENDING');
      expect(RfqBidService.stageOf(bid(RfqBidType.BUDGETARY, RfqBidRecordStatus.IN_EVALUATION), false, false, 'NONE').stage).toBe('BUDGETARY_REVIEW_IN_PROGRESS');
    });

    it('a superseded revision keeps its bids for reference only; a reader cannot send', () => {
      const old = RfqBidService.toRecord(bid(RfqBidType.TECHNICAL), { sealedBid: false, status: RfqStatus.SUPERSEDED }, undefined, { sealed: false, opening: 'NONE', buyer: true });
      expect(old.canSendForEvaluation).toBe(false);
      const reader = RfqBidService.toRecord(bid(RfqBidType.TECHNICAL), { sealedBid: false, status: RfqStatus.ISSUED }, undefined, { sealed: false, opening: 'NONE', buyer: false });
      expect(reader.canSendForEvaluation).toBe(false);
    });
  });

  describe('sendForEvaluation (server-side checks)', () => {
    const make = (bidRow: any, rfqRow: any, sealed: 'ALL' | Set<string> = new Set()) => {
      const access: any = { assertBuyer: jest.fn(), isBuyer: () => true, isReader: () => true, isVendorAccount: (a: any) => a.isInternal === false };
      const rfqService: any = { sealedVendorIds: jest.fn().mockResolvedValue(sealed), record: jest.fn() };
      return new RfqBidService(
        { findOne: jest.fn().mockResolvedValue(bidRow) } as any,
        { findOne: jest.fn().mockResolvedValue(rfqRow) } as any,
        { transaction: jest.fn() } as any, {} as any, access, rfqService, {} as any,
      );
    };
    const commercial = { id: 'b', bidNumber: 'BID02-0000001-C', bidType: RfqBidType.COMMERCIAL, status: RfqBidRecordStatus.SUBMITTED, rfqId: 'r1', rfqVendorId: 'rv1' };

    it('refuses a sealed commercial bid before the Bid Opening', async () => {
      await expect(make(commercial, { id: 'r1', status: RfqStatus.ISSUED, sealedBid: true, vendors: [] }, 'ALL').sendForEvaluation('o1', 'b', buyer as any))
        .rejects.toBeInstanceOf(ForbiddenException);
    });

    it('refuses a bid of a superseded revision and a bid already sent', async () => {
      await expect(make(commercial, { id: 'r1', status: RfqStatus.SUPERSEDED, revisionNo: 0, sealedBid: false, vendors: [] }).sendForEvaluation('o1', 'b', buyer as any))
        .rejects.toBeInstanceOf(ConflictException);
      await expect(make({ ...commercial, status: RfqBidRecordStatus.IN_EVALUATION }, { id: 'r1', status: RfqStatus.ISSUED, sealedBid: false, vendors: [] }).sendForEvaluation('o1', 'b', buyer as any))
        .rejects.toBeInstanceOf(ConflictException);
    });

    it('vendors cannot read Bids', async () => {
      await expect(make(commercial, {}).detail('o1', 'r1', vendorActor as any)).rejects.toBeInstanceOf(ForbiddenException);
      await expect(make(commercial, {}).list('o1', {}, vendorActor as any)).rejects.toBeInstanceOf(ForbiddenException);
    });
  });
});

describe('Vendor confidentiality', () => {
  it('a vendor payload never carries the Sealed Bid flag or the RFQ Type — only whether prices are requested', () => {
    const masked = RfqService.maskedForVendor({ sealedBid: true, ndaScope: RfqNdaScope.TECHNICAL, pricesRequested: false, rfqNumber: 'X' });
    expect(masked).toEqual({ sealedBid: null, ndaScope: null, pricesRequested: false, rfqNumber: 'X', bidParts: [] });
    expect(RfqService.maskedForVendor({ sealedBid: true, ndaScope: RfqNdaScope.TECHNICAL_AND_COMMERCIAL, pricesRequested: true }).pricesRequested).toBe(true);
    expect(JSON.stringify(RfqService.maskedForVendor({ sealedBid: true, ndaScope: RfqNdaScope.COMMERCIAL, pricesRequested: true }))).not.toMatch(/COMMERCIAL|true,"ndaScope"/);
    expect(JSON.stringify(RfqService.maskedForVendor({ sealedBid: true, ndaScope: RfqNdaScope.BUDGETARY, pricesRequested: true }))).not.toMatch(/BUDGETARY/);
  });

  it('a two-part RFQ tells the vendor its Technical and Commercial Bid — still no RFQ Type or sealed flag', () => {
    const masked = RfqService.maskedForVendor({ sealedBid: true, ndaScope: RfqNdaScope.TECHNICAL_AND_COMMERCIAL, pricesRequested: true });
    expect(masked).toEqual({ sealedBid: null, ndaScope: null, pricesRequested: true, bidParts: ['TECHNICAL', 'COMMERCIAL'] });
  });

  it('the quotation lock message does not reveal a bid opening', () => {
    const msg = RfqService.quotationLock({ bidClosingDate: '2000-01-01' } as any, { status: 'RESPONDED' } as any, true, new Date());
    expect(msg).not.toMatch(/sealed|opened|opening/i);
  });
});
