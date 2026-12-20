import { BadRequestException } from '@nestjs/common';
import { RfqService } from './rfq.service';
import { RfqVendorResponseService } from './rfq-vendor-response.service';
import { RfqDocument } from './entities/rfq-document.entity';
import { BUYER_COMMERCIAL_TERMS_MESSAGE, RfqDocumentSection } from './enums/rfq.enums';

const bare = <T>(cls: { prototype: T }): any => Object.create(cls.prototype as object);

describe('Commercial Terms are the vendor\'s (RFQ-COM-001)', () => {
  it('keeps what the vendor filled, trimmed, including its remarks', () => {
    expect(RfqVendorResponseService.commercialTerms({ incoterms: ' FOB Chennai ', remarks: 'Prices valid 60 days', warranty: '  ' }))
      .toEqual({ incoterms: 'FOB Chennai', remarks: 'Prices valid 60 days' });
    expect(RfqVendorResponseService.commercialTerms({ paymentTerms: '' })).toBeNull();
  });

  it('refuses a buyer request that sets a commercial term; blank values pass', () => {
    expect(() => RfqService.assertNoBuyerCommercialTerms({ paymentTerms: '30 days' } as never)).toThrow(BUYER_COMMERCIAL_TERMS_MESSAGE);
    expect(() => RfqService.assertNoBuyerCommercialTerms({ paymentTerms: null, incoterms: '  ', subject: 'Pipes' } as never)).not.toThrow();
  });

  it('a sealed, unopened bid hides the vendor\'s Commercial Terms with its prices', () => {
    const r: any = { vendors: [{ id: 'v1' }, { id: 'v2' }], responses: [
      { id: 'v1', quotes: [], commercialTerms: { incoterms: 'FOB' } },
      { id: 'v2', quotes: [], commercialTerms: { incoterms: 'CIF' } },
    ] };
    const out = RfqService.withoutVendorPrices(r, new Set(['v1']));
    expect(out.responses.map((x) => x.commercialTerms)).toEqual([null, { incoterms: 'CIF' }]);
  });
});

describe('Vendor Documents (RFQ-DOC-001)', () => {
  const doc = (url: string, documentName: string) =>
    ({ section: RfqDocumentSection.VENDOR_QUALIFICATION, documentUrl: url, documentName, fileName: url.split('/').pop() } as any);

  it('every document needs its own title', () => {
    const svc = bare(RfqVendorResponseService);
    expect(() => svc.resolveVendorDocuments([doc('u/a.pdf', '  ')], RfqDocumentSection.VENDOR_QUALIFICATION)).toThrow(/title for document 1 \(a\.pdf\)/);
    expect(svc.resolveVendorDocuments([doc('u/a.pdf', ' Registration ')], RfqDocumentSection.VENDOR_QUALIFICATION)[0].documentName).toBe('Registration');
    expect(() => svc.resolveVendorDocuments([{ ...doc('u/a.pdf', 'x'), section: RfqDocumentSection.DRAWING_DATASHEET }], RfqDocumentSection.VENDOR_QUALIFICATION))
      .toThrow(BadRequestException);
  });

  it('adding a document keeps the others (same record, same upload date); a removed one is deleted; a renamed one keeps its file', async () => {
    const svc = bare(RfqVendorResponseService);
    const old = new Date('2026-12-01T10:00:00Z');
    const rows: any[] = [
      { id: 'd1', documentUrl: 'u/cap.pdf', documentName: 'Capability', uploadedAt: old },
      { id: 'd2', documentUrl: 'u/old.pdf', documentName: 'Old', uploadedAt: old },
    ];
    const manager: any = {
      find: jest.fn(async () => rows.map((r) => ({ ...r }))),
      delete: jest.fn(async () => undefined),
      update: jest.fn(async () => undefined),
      create: jest.fn((_e: unknown, v: object) => v),
      save: jest.fn(async (_e: unknown, v: object) => v),
    };
    await svc.writeVendorDocuments(manager, { id: 'rfq', organizationId: 'org' }, { id: 'rv' },
      [doc('u/cap.pdf', 'Technical Capability Statement'), doc('u/reg.pdf', 'Company Registration Certificate')],
      RfqDocumentSection.VENDOR_QUALIFICATION, 'v@x.test');
    expect(manager.delete).toHaveBeenCalledTimes(1);
    expect(manager.delete.mock.calls[0][1]).toEqual({ id: expect.objectContaining({ _value: ['d2'] }) });
    expect(manager.update).toHaveBeenCalledWith(RfqDocument, { id: 'd1' }, { documentName: 'Technical Capability Statement' });
    expect(manager.save).toHaveBeenCalledTimes(1);
    expect(manager.save.mock.calls[0][1]).toMatchObject({ documentUrl: 'u/reg.pdf', documentName: 'Company Registration Certificate', rfqVendorId: 'rv' });
  });
});
