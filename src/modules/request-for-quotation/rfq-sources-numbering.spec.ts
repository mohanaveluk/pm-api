import { BadRequestException, ConflictException } from '@nestjs/common';
import * as ExcelJS from 'exceljs';
import { RfqService } from './rfq.service';
import { parseMaterialList } from './rfq-material-list.parser';
import { FILE_UPLOAD_TYPE_MESSAGE, PURCHASE_ORDER_SOURCE_MESSAGE, RfqItemSource, RfqNdaScope } from './enums/rfq.enums';

const ORG = '11111111-1111-1111-1111-111111111111';
const PROJECT = '22222222-2222-2222-2222-222222222222';

/** A bare service for its private rules (they use no repository besides the ones stubbed). */
function bareService(over: Record<string, unknown> = {}): any {
  return Object.assign(Object.create(RfqService.prototype), over);
}

async function xlsx(rows: unknown[][], name = 'list.xlsx'): Promise<Express.Multer.File> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Materials');
  rows.forEach((r) => ws.addRow(r));
  const buffer = Buffer.from(await wb.xlsx.writeBuffer());
  return { originalname: name, buffer, size: buffer.length, mimetype: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' } as any;
}

describe('RFQ numbers: project prefix + 7 digits', () => {
  it('takes the first three letters / digits of the project name, upper case', () => {
    expect(RfqService.rfqNumberPrefix('Anthur Pharma')).toBe('ANT');
    expect(RfqService.rfqNumberPrefix('  a-1 Tower')).toBe('A1T');
    expect(RfqService.rfqNumberPrefix('Ré Plant')).toBe('REP');
    expect(RfqService.rfqNumberPrefix('Zo')).toBe('ZOX');
    expect(RfqService.rfqNumberPrefix('***')).toBe('RFQ');
  });

  it('numbers per project from 0000001 and skips a number already in use', async () => {
    let seq = 0;
    const generateCode = jest.fn(async (_qr: unknown, _org: string, key: string, width: number) => {
      expect(key).toBe(`RFQ_NO:${PROJECT}`);
      return String(++seq).padStart(width, '0');
    });
    const svc = bareService({ masterCodeService: { generateCode } });
    // ANT0000001 was typed by hand on another RFQ; ANT0000002 is free.
    const count = jest.fn(async (_entity: unknown, opts: any) => (opts.where.rfqNumber === 'ANT0000001' ? 1 : 0));
    const qr: any = { manager: { count } };
    await expect(svc.nextRfqNumber(qr, ORG, PROJECT, 'Anthur Pharma')).resolves.toBe('ANT0000002');
    expect(generateCode).toHaveBeenCalledTimes(2);
  });

  it('gives up after many taken numbers (asks the user to type one)', async () => {
    const svc = bareService({ masterCodeService: { generateCode: jest.fn(async () => '0000001') } });
    const qr: any = { manager: { count: jest.fn(async () => 1) } };
    await expect(svc.nextRfqNumber(qr, ORG, PROJECT, 'Anthur')).rejects.toBeInstanceOf(ConflictException);
  });

  it('previews the next number of the active project', async () => {
    const previewCode = jest.fn().mockResolvedValue('0000005');
    const svc = bareService({ masterCodeService: { previewCode } });
    await expect(svc.previewRfqNumber(ORG, PROJECT, 'Rocket Works')).resolves.toBe('ROC0000005');
    expect(previewCode).toHaveBeenCalledWith(ORG, `RFQ_NO:${PROJECT}`, 7);
  });
});

describe('RFQ material sources', () => {
  const svc = bareService();
  const upload = (n = 1) => Array.from({ length: n }, () => ({ source: RfqItemSource.FILE_UPLOAD, description: 'Pipe', uom: 'M', rfqQuantity: 1 }));
  const message = (fn: () => void) => { try { fn(); return 'ok'; } catch (e: any) { return e instanceof BadRequestException ? e.message : 'other'; } };

  it('Purchase Order is refused until the Purchase Order module exists', () => {
    expect(message(() => svc.assertSource(RfqItemSource.PURCHASE_ORDER, 0, [], RfqNdaScope.BUDGETARY))).toBe(PURCHASE_ORDER_SOURCE_MESSAGE);
  });

  it('Upload File only for a Budgetary RFQ, with uploaded lines only and no requisitions', () => {
    expect(message(() => svc.assertSource(RfqItemSource.FILE_UPLOAD, 0, upload(), RfqNdaScope.BUDGETARY))).toBe('ok');
    for (const type of [RfqNdaScope.TECHNICAL, RfqNdaScope.COMMERCIAL, RfqNdaScope.TECHNICAL_AND_COMMERCIAL, null]) {
      expect(message(() => svc.assertSource(RfqItemSource.FILE_UPLOAD, 0, upload(), type))).toBe(FILE_UPLOAD_TYPE_MESSAGE);
    }
    expect(message(() => svc.assertSource(RfqItemSource.FILE_UPLOAD, 1, upload(), RfqNdaScope.BUDGETARY))).toContain('remove the material requisitions');
    expect(message(() => svc.assertSource(RfqItemSource.FILE_UPLOAD, 0,
      [{ source: RfqItemSource.MATERIAL_MASTER, materialId: 'x', rfqQuantity: 1 }], RfqNdaScope.BUDGETARY))).toContain('uploaded material list');
    // Changing the type of a draft without resending the items is checked too.
    expect(message(() => svc.assertSourceType(RfqItemSource.FILE_UPLOAD, RfqNdaScope.COMMERCIAL))).toBe(FILE_UPLOAD_TYPE_MESSAGE);
  });

  it('the other sources still work with any type', () => {
    expect(message(() => svc.assertSource(RfqItemSource.MATERIAL_MASTER, 0, [{ source: RfqItemSource.MATERIAL_MASTER, materialId: 'x', rfqQuantity: 1 }], RfqNdaScope.TECHNICAL))).toBe('ok');
    expect(message(() => svc.assertSource(RfqItemSource.MATERIAL_REQUISITION, 1, [], RfqNdaScope.COMMERCIAL))).toBe('ok');
  });
});

describe('parseMaterialList', () => {
  it('reads Item Code / Description / UOM / Quantity rows and reports the bad ones', async () => {
    const file = await xlsx([
      ['Item Code', 'Description', 'UOM', 'Qty'],
      ['P-1', 'Carbon steel pipe 2"', 'M', 120],
      [null, 'Gate valve 2"', 'EA', '1,500'],
      ['P-3', 'Flange', 'EA', 0],
      ['P-4', '', 'EA', 2],
      [],
      ['P-5', 'Gasket', '', 4],
    ]);
    const res = await parseMaterialList(file);
    expect(res.items).toEqual([
      { row: 2, itemCode: 'P-1', description: 'Carbon steel pipe 2"', uom: 'M', quantity: 120 },
      { row: 3, itemCode: null, description: 'Gate valve 2"', uom: 'EA', quantity: 1500 },
    ]);
    expect(res.errors).toEqual([
      'Row 4: enter a quantity greater than 0',
      'Row 5: enter the description',
      'Row 7: enter the UOM',
    ]);
  });

  it('finds the header below a title row, and needs Description, UOM and Quantity columns', async () => {
    const titled = await xlsx([['Material list — Budgetary'], ['Description', 'Unit', 'Quantity'], ['Cable', 'M', 10]]);
    expect((await parseMaterialList(titled)).items).toHaveLength(1);
    await expect(parseMaterialList(await xlsx([['Name', 'Amount'], ['x', 1]]))).rejects.toThrow('No header row found');
    await expect(parseMaterialList(await xlsx([['Description', 'Qty'], ['x', 1]]))).rejects.toThrow('Add a UOM column');
  });

  it('accepts .xlsx and .csv only, up to 5 MB', async () => {
    await expect(parseMaterialList({ originalname: 'list.pdf', buffer: Buffer.from('%PDF'), size: 4 } as any)).rejects.toThrow('Excel (.xlsx) or CSV');
    const big = await xlsx([['Description', 'UOM', 'Qty']]);
    await expect(parseMaterialList({ ...big, size: 6 * 1024 * 1024 })).rejects.toThrow('larger than 5 MB');
    const csv = Buffer.from('Description,UOM,Quantity\nBolt,EA,50\n');
    expect((await parseMaterialList({ originalname: 'l.csv', buffer: csv, size: csv.length } as any)).items[0]).toMatchObject({ description: 'Bolt', quantity: 50 });
  });
});
