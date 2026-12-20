import { ConflictException, NotFoundException } from '@nestjs/common';
import { DocumentNumberService, DocumentNumberType, formatDocumentNumber, projectCodeSuffix } from './document-number.service';

const ORG = 'org-1';

function setup(code: string | null = '0002') {
  const counters = new Map<string, number>();
  const masterCodes = {
    generateCode: jest.fn(async (_qr: unknown, _org: string, key: string, width: number) => {
      counters.set(key, (counters.get(key) ?? 0) + 1);
      return String(counters.get(key)).padStart(width, '0');
    }),
    previewCode: jest.fn(async (_org: string, key: string, width: number) => String((counters.get(key) ?? 0) + 1).padStart(width, '0')),
  };
  const manager: any = { findOne: jest.fn(async () => (code === null ? null : { id: 'p', code })) };
  return { svc: new DocumentNumberService(masterCodes as never), manager, qr: { manager } as any, masterCodes };
}

describe('Document numbers (RFQ02-0000001 / MR02-0000001 / PO02-0000001)', () => {
  it('uses the last two digits of the project code', () => {
    expect(projectCodeSuffix('0002')).toBe('02');
    expect(projectCodeSuffix('0114')).toBe('14');
    expect(projectCodeSuffix('7')).toBe('07');
    expect(projectCodeSuffix('PRJ')).toBe('00');
    expect(formatDocumentNumber(DocumentNumberType.PURCHASE_ORDER, '02', '0000001')).toBe('PO02-0000001');
  });

  it('numbers each document type separately and in sequence', async () => {
    const { svc, qr } = setup();
    const free = async () => false;
    await expect(svc.next(qr, ORG, 'p', DocumentNumberType.RFQ, free)).resolves.toBe('RFQ02-0000001');
    await expect(svc.next(qr, ORG, 'p', DocumentNumberType.RFQ, free)).resolves.toBe('RFQ02-0000002');
    await expect(svc.next(qr, ORG, 'p', DocumentNumberType.MATERIAL_REQUISITION, free)).resolves.toBe('MR02-0000001');
  });

  it('projects whose codes end in the same two digits share one series, so they never get the same number', async () => {
    const { svc, qr, manager } = setup('0002');
    const free = async () => false;
    const a = await svc.next(qr, ORG, 'p', DocumentNumberType.RFQ, free);
    manager.findOne.mockResolvedValueOnce({ id: 'q', code: '0102' });
    const b = await svc.next(qr, ORG, 'q', DocumentNumberType.RFQ, free);
    expect([a, b]).toEqual(['RFQ02-0000001', 'RFQ02-0000002']);
  });

  it('skips taken numbers, gives up after many, and previews without reserving', async () => {
    const { svc, qr, manager, masterCodes } = setup();
    await expect(svc.next(qr, ORG, 'p', DocumentNumberType.RFQ, async (n) => n === 'RFQ02-0000001')).resolves.toBe('RFQ02-0000002');
    await expect(svc.preview(manager, ORG, 'p', DocumentNumberType.RFQ)).resolves.toBe('RFQ02-0000003');
    await expect(svc.preview(manager, ORG, 'p', DocumentNumberType.RFQ)).resolves.toBe('RFQ02-0000003');
    expect(masterCodes.previewCode).toHaveBeenCalledWith(ORG, 'RFQ_NO:02', 7);
    await expect(svc.next(qr, ORG, 'p', DocumentNumberType.RFQ, async () => true)).rejects.toBeInstanceOf(ConflictException);
  });

  it('refuses a project of another organization', async () => {
    const { svc, manager } = setup(null);
    await expect(svc.preview(manager, ORG, 'p', DocumentNumberType.RFQ)).rejects.toBeInstanceOf(NotFoundException);
  });
});
