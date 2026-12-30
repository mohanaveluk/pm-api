import { BadRequestException, ConflictException } from '@nestjs/common';
import { RfqService, RfqSnapshot } from './rfq.service';
import { RfqItemSource, RfqStatus, RfqVendorStatus } from './enums/rfq.enums';

const bare = <T>(cls: { prototype: T }): any => Object.create(cls.prototype as object);

const snap = (over: Partial<RfqSnapshot> = {}): RfqSnapshot => ({
  texts: { subject: 'Pipes', scopeDescription: 'Supply of pipes' },
  clientId: 'c1',
  bidClosingDate: '2027-01-10',
  items: new Map([['i1', 10], ['i2', 5]]),
  documents: ['TECHNICAL_SPECIFICATION|u/spec.pdf'],
  checklist: 'TECHNICAL|Datasheet',
  compliances: 'ASME B31.3',
  ...over,
});

describe('Changing an issued RFQ in place (until the bid closing date)', () => {
  it('describes what changed in the vendors\' words', () => {
    const after = snap({
      texts: { subject: 'Pipes', scopeDescription: 'Supply and delivery of pipes' },
      bidClosingDate: '2027-01-20',
      items: new Map([['i1', 12], ['i3', 1]]),
      documents: ['TECHNICAL_SPECIFICATION|u/spec-rev.pdf'],
    });
    expect(RfqService.describeChanges(snap(), after)).toEqual([
      'Scope of Supply / Work',
      'Bid closing date: 2027-01-10 → 2027-01-20',
      'Price Schedule: 1 line added, 1 line removed, 1 quantity changed',
      'Documents: 1 added, 1 removed',
    ]);
    expect(RfqService.describeChanges(snap(), snap())).toEqual([]);
  });

  it('project, sealed bid, RFQ type, material source and RFQ number stay fixed once issued; the same values pass', () => {
    const rfq: any = { projectId: 'p1', sealedBid: true, ndaScope: 'COMMERCIAL', materialSource: RfqItemSource.MATERIAL_REQUISITION, rfqNumber: 'RFQ02-0000001' };
    expect(() => RfqService.assertIssuedLocks(rfq, { projectId: 'p1', sealedBid: true, ndaScope: 'COMMERCIAL' } as any)).not.toThrow();
    expect(() => RfqService.assertIssuedLocks(rfq, { sealedBid: false } as any)).toThrow(/Sealed Bid cannot change — create a New Version/);
    expect(() => RfqService.assertIssuedLocks(rfq, { projectId: 'p2', ndaScope: 'TECHNICAL' } as any)).toThrow(/the project, the RFQ Type/);
    expect(() => RfqService.assertIssuedLocks(rfq, { vendorIds: [] } as any)).toThrow(BadRequestException);
  });

  it('the closing date is the backend\'s calendar: closed only once the closing day has ended', () => {
    const now = new Date('2027-01-10T12:00:00Z');
    expect(RfqService.closingPassed({ bidClosingDate: '2027-01-10' } as any, now)).toBe(false);
    expect(RfqService.closingPassed({ bidClosingDate: '2027-01-08' } as any, now)).toBe(true);
    expect(RfqService.closingPassed({ bidClosingDate: null } as any, now)).toBe(false);
  });

  it('matches price-schedule lines across saves, so the vendors\' prices on kept lines survive', () => {
    expect(RfqService.itemKey({ source: RfqItemSource.MATERIAL_REQUISITION, requisitionItemId: 'l1' })).toBe('R|l1');
    expect(RfqService.itemKey({ source: RfqItemSource.MATERIAL_MASTER, materialId: 'm1' })).toBe('M|m1');
    expect(RfqService.itemKey({ source: RfqItemSource.FILE_UPLOAD, itemCode: ' P-1 ', description: 'Pipe', uom: 'M' }))
      .toBe(RfqService.itemKey({ source: RfqItemSource.FILE_UPLOAD, itemCode: 'p-1', description: ' pipe', uom: 'm' }));
  });

  it('a kept line keeps its id; a new quantity recomputes the vendors\' totals; a removed line is deleted', async () => {
    const svc = bare(RfqService);
    const existing = [
      { id: 'i1', source: 'MATERIAL_REQUISITION', requisitionItemId: 'l1', rfqQuantity: '10', lineNumber: 1 },
      { id: 'i2', source: 'MATERIAL_REQUISITION', requisitionItemId: 'l2', rfqQuantity: '5', lineNumber: 2 },
    ];
    const saved: any[] = [];
    const manager: any = {
      find: jest.fn(async (entity: { name: string }) => (entity.name === 'RfqItem'
        ? existing
        : [{ id: 'q1', unitPrice: '3.5', exchangeRate: '2', totalPriceUsd: null }])),
      create: jest.fn((_e: unknown, v: object) => v),
      save: jest.fn(async (_e: unknown, v: object) => { saved.push(v); return v; }),
      update: jest.fn(async () => undefined),
      delete: jest.fn(async () => undefined),
    };
    await svc.writeItemsInPlace(manager, { id: 'rfq', organizationId: 'org' }, [
      { source: 'MATERIAL_REQUISITION', requisitionItemId: 'l1', rfqQuantity: 12, lineNumber: 1 },
      { source: 'MATERIAL_REQUISITION', requisitionItemId: 'l9', rfqQuantity: 1, lineNumber: 2 },
    ]);
    expect(saved.map((s) => s.id ?? 'new')).toEqual(['i1', 'new']);
    expect(manager.update).toHaveBeenCalledWith(expect.anything(), { id: 'q1' }, { totalPrice: 42, totalPriceUsd: 84 });
    expect(manager.delete).toHaveBeenCalledWith(expect.anything(), { id: expect.objectContaining({ _value: ['i2'] }) });
  });

  it('vendors already sent the RFQ cannot be taken off; new vendors need an email address', async () => {
    const svc = bare(RfqService);
    const manager: any = { find: jest.fn(async () => [{ id: 'rv1', vendorId: 'v1', sequence: 1, vendor: { vendorName: 'Acme' } }]) };
    await expect(svc.addVendorsToIssued(manager, { id: 'rfq' }, [{ id: 'v2', vendorName: 'Beta', email: 'b@x.test' }]))
      .rejects.toThrow('Acme has already been sent this RFQ and cannot be removed.');
    await expect(svc.addVendorsToIssued(manager, { id: 'rfq' }, [{ id: 'v1' }, { id: 'v2', vendorName: 'Beta', email: null }]))
      .rejects.toThrow(/Add an email address to vendor Beta/);
  });

  it('the buyer edits an issued revision until closing; not after closing or the opening; extension stays until the opening', () => {
    const svc = bare(RfqService);
    const actor: any = { email: 'buyer@x.test' };
    const future = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
    const past = new Date(Date.now() - 5 * 86_400_000).toISOString().slice(0, 10);
    const issued = (bidClosingDate: string): any => ({ status: RfqStatus.ISSUED, isLatestRevision: true, bidClosingDate });
    const p = (rfq: any, opened = false) => svc.permissionsFor(rfq, 'BUYER', null, actor, opened);
    expect(p(issued(future))).toMatchObject({ canEditBuyer: true, canEditCompliance: true, canExtendClosing: true });
    expect(p(issued(past))).toMatchObject({ canEditBuyer: false, canEditCompliance: false, canExtendClosing: true });
    expect(p(issued(future), true)).toMatchObject({ canEditBuyer: false, canExtendClosing: false });
  });

  it('acknowledgement is optional: an issued vendor can prepare and submit its quotation', () => {
    const svc = bare(RfqService);
    const rfq: any = { status: RfqStatus.ISSUED, isLatestRevision: true, bidClosingDate: '2999-01-01' };
    const perm = svc.permissionsFor(rfq, 'VENDOR', { id: 'rv', status: RfqVendorStatus.ISSUED }, { email: 'v@x.test' }, false);
    expect(perm).toMatchObject({ canEditVendor: true, canAcknowledge: true });
    const declined = svc.permissionsFor(rfq, 'VENDOR', { id: 'rv', status: RfqVendorStatus.DECLINED }, { email: 'v@x.test' }, false);
    expect(declined.canEditVendor).toBe(false);
  });

  it('extension: a later date and a reason are required; not once the bids are opened', async () => {
    const svc = bare(RfqService);
    const rfq: any = { id: 'r', status: RfqStatus.ISSUED, isLatestRevision: true, sealedBid: true, bidClosingDate: '2999-01-10' };
    svc.access = { assertBuyer: jest.fn() };
    svc.loadOrThrow = jest.fn(async () => rfq);
    svc.bidsOpened = jest.fn(async () => false);
    await expect(svc.extendBidClosing('org', 'r', { bidClosingDate: '2999-01-05', reason: 'More time' }, {} as any))
      .rejects.toThrow(/later than the current one \(2999-01-10\)/);
    await expect(svc.extendBidClosing('org', 'r', { bidClosingDate: '2999-02-01', reason: '  ' }, {} as any))
      .rejects.toThrow(/reason for the extension/);
    svc.bidsOpened = jest.fn(async () => true);
    await expect(svc.extendBidClosing('org', 'r', { bidClosingDate: '2999-02-01', reason: 'x' }, {} as any)).rejects.toThrow(ConflictException);
  });
});
