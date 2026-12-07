import { BadRequestException, ConflictException } from '@nestjs/common';
import * as ExcelJS from 'exceljs';
import { RfqService } from './rfq.service';
import { buildMaterialListTemplate, parseMaterialList } from './rfq-material-list.parser';
import { PURCHASE_ORDER_SOURCE_MESSAGE, RFQ_DEFAULT_CHECKLIST, RfqChecklistSection, RfqItemSource, RfqNdaScope } from './enums/rfq.enums';
import { checklistTemplate } from './rfq-mapper';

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
    const svc = bareService({ masterCodeService: { generateCode }, projectPrefix: jest.fn(async () => 'ANT') });
    // ANT0000001 was typed by hand on another RFQ; ANT0000002 is free.
    const count = jest.fn(async (_entity: unknown, opts: any) => (opts.where.rfqNumber === 'ANT0000001' ? 1 : 0));
    const qr: any = { manager: { count } };
    await expect(svc.nextRfqNumber(qr, ORG, PROJECT)).resolves.toBe('ANT0000002');
    expect(svc.projectPrefix).toHaveBeenCalledWith(qr.manager, ORG, PROJECT, true);
    expect(generateCode).toHaveBeenCalledTimes(2);
  });

  it('gives up after many taken numbers (asks the user to type one)', async () => {
    const svc = bareService({ masterCodeService: { generateCode: jest.fn(async () => '0000001') }, projectPrefix: jest.fn(async () => 'ANT') });
    const qr: any = { manager: { count: jest.fn(async () => 1) } };
    await expect(svc.nextRfqNumber(qr, ORG, PROJECT)).rejects.toBeInstanceOf(ConflictException);
  });

  it('previews the next number of the active project (without assigning the prefix)', async () => {
    const previewCode = jest.fn().mockResolvedValue('0000005');
    const svc = bareService({ masterCodeService: { previewCode }, dataSource: { manager: {} }, projectPrefix: jest.fn(async () => 'ROC') });
    await expect(svc.previewRfqNumber(ORG, PROJECT)).resolves.toBe('ROC0000005');
    expect(svc.projectPrefix).toHaveBeenCalledWith({}, ORG, PROJECT, false);
    expect(previewCode).toHaveBeenCalledWith(ORG, `RFQ_NO:${PROJECT}`, 7);
  });
});

describe('RFQ number prefix: unique per project', () => {
  const OTHER = '33333333-3333-3333-3333-333333333333';
  it('offers the first three characters, then the initials, then the first two with a later word', () => {
    const c = RfqService.prefixCandidates('ONGC South Field Development');
    expect(c.slice(0, 5)).toEqual(['ONG', 'OSF', 'ONS', 'ONF', 'OND']);
    expect(new Set(c).size).toBe(c.length);
    expect(c.every((p) => /^[A-Z0-9]{3}$/.test(p))).toBe(true);
    expect(RfqService.prefixCandidates('Anthur Pharma').slice(0, 2)).toEqual(['ANT', 'ANP']);
  });

  /** A manager over two projects: ONGC North (with its RFQs) and the project being numbered. */
  function manager(opts: { mine: Record<string, unknown>; others?: Array<{ id: string; documentPrefix: string | null }>; numbersOf?: Record<string, string[]>; dupOnce?: string }) {
    const project: any = { id: PROJECT, projectName: 'ONGC South Field Development', documentPrefix: null, ...opts.mine };
    let dup = opts.dupOnce;
    return {
      project,
      findOne: jest.fn(async () => project),
      find: jest.fn(async () => opts.others ?? []),
      update: jest.fn(async (_e: unknown, _w: unknown, patch: any) => {
        if (dup && patch.documentPrefix === dup) { dup = undefined; throw Object.assign(new Error('dup'), { code: 'ER_DUP_ENTRY' }); }
        project.documentPrefix = patch.documentPrefix;
        return { affected: 1 };
      }),
      query: jest.fn(async (_sql: string, [projectId, , , pattern]: string[]) => {
        const prefix = pattern.slice(1, 4);
        const owners = Object.entries(opts.numbersOf ?? {}).filter(([, nums]) => nums.some((n) => n.startsWith(prefix))).map(([p]) => p);
        return [{ mine: owners.includes(projectId) ? 1 : 0, others: owners.some((p) => p !== projectId) ? 1 : 0 }];
      }),
    };
  }

  it('a second "ONGC …" project does not reuse ONG (taken by the first project\'s RFQs) and keeps the one it gets', async () => {
    const svc = bareService();
    const m = manager({ mine: {}, numbersOf: { [OTHER]: ['ONG0000001'] } });
    await expect(svc.projectPrefix(m, ORG, PROJECT, false)).resolves.toBe('OSF');
    expect(m.update).not.toHaveBeenCalled(); // a preview assigns nothing
    await expect(svc.projectPrefix(m, ORG, PROJECT, true)).resolves.toBe('OSF');
    expect(m.project.documentPrefix).toBe('OSF');
    await expect(svc.projectPrefix(m, ORG, PROJECT, true)).resolves.toBe('OSF');
  });

  it('skips prefixes stored on other projects; the first project keeps ONG for its own RFQs', async () => {
    const svc = bareService();
    const stored = manager({ mine: {}, others: [{ id: OTHER, documentPrefix: 'ONG' }, { id: 'x', documentPrefix: 'OSF' }] });
    await expect(svc.projectPrefix(stored, ORG, PROJECT, true)).resolves.toBe('ONS');
    const first = manager({ mine: { projectName: 'ONGC North Field Development' }, numbersOf: { [PROJECT]: ['ONG0000001'] } });
    await expect(svc.projectPrefix(first, ORG, PROJECT, true)).resolves.toBe('ONG');
  });

  it('when two projects take the same prefix at once, the unique index decides and the loser takes the next one', async () => {
    const svc = bareService();
    const m = manager({ mine: {}, dupOnce: 'ONG' });
    await expect(svc.projectPrefix(m, ORG, PROJECT, true)).resolves.toBe('OSF');
  });
});

describe('RFQ material sources', () => {
  const svc = bareService();
  const upload = (n = 1) => Array.from({ length: n }, () => ({ source: RfqItemSource.FILE_UPLOAD, description: 'Pipe', uom: 'M', rfqQuantity: 1 }));
  const message = (fn: () => void) => { try { fn(); return 'ok'; } catch (e: any) { return e instanceof BadRequestException ? e.message : 'other'; } };

  it('Purchase Order is refused until the Purchase Order module exists', () => {
    expect(message(() => svc.assertSource(RfqItemSource.PURCHASE_ORDER, 0, [], RfqNdaScope.BUDGETARY))).toBe(PURCHASE_ORDER_SOURCE_MESSAGE);
  });

  it('Upload File for every type of bid, with uploaded lines only and no requisitions', () => {
    for (const type of [RfqNdaScope.BUDGETARY, RfqNdaScope.TECHNICAL, RfqNdaScope.COMMERCIAL, RfqNdaScope.TECHNICAL_AND_COMMERCIAL, null]) {
      expect(message(() => svc.assertSource(RfqItemSource.FILE_UPLOAD, 0, upload(), type))).toBe('ok');
    }
    expect(message(() => svc.assertSource(RfqItemSource.FILE_UPLOAD, 1, upload(), RfqNdaScope.BUDGETARY))).toContain('remove the material requisitions');
    expect(message(() => svc.assertSource(RfqItemSource.FILE_UPLOAD, 0,
      [{ source: RfqItemSource.MATERIAL_MASTER, materialId: 'x', rfqQuantity: 1 }], RfqNdaScope.BUDGETARY))).toContain('uploaded material list');
    expect(message(() => svc.assertSourceType(RfqItemSource.FILE_UPLOAD, RfqNdaScope.COMMERCIAL))).toBe('ok');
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
      'Row 5: enter the material name',
      'Row 7: enter the unit',
    ]);
  });

  it('finds the header below a title row, and needs Description, UOM and Quantity columns', async () => {
    const titled = await xlsx([['Material list — Budgetary'], ['Description', 'Unit', 'Quantity'], ['Cable', 'M', 10]]);
    expect((await parseMaterialList(titled)).items).toHaveLength(1);
    await expect(parseMaterialList(await xlsx([['Name', 'Amount'], ['x', 1]]))).rejects.toThrow('No header row found');
    await expect(parseMaterialList(await xlsx([['Description', 'Qty'], ['x', 1]]))).rejects.toThrow('Add a Unit column');
  });

  it('accepts .xlsx and .csv only, up to 5 MB', async () => {
    await expect(parseMaterialList({ originalname: 'list.pdf', buffer: Buffer.from('%PDF'), size: 4 } as any)).rejects.toThrow('Excel (.xlsx) or CSV');
    const big = await xlsx([['Description', 'UOM', 'Qty']]);
    await expect(parseMaterialList({ ...big, size: 6 * 1024 * 1024 })).rejects.toThrow('larger than 5 MB');
    const csv = Buffer.from('Description,UOM,Quantity\nBolt,EA,50\n');
    expect((await parseMaterialList({ originalname: 'l.csv', buffer: csv, size: csv.length } as any)).items[0]).toMatchObject({ description: 'Bolt', quantity: 50 });
  });
});

describe('Material list template', () => {
  it('has the columns Sr# | Material Name | Unit | RFQ Quantity, and a filled-in copy reads back (Sr# is not imported)', async () => {
    const buffer = await buildMaterialListTemplate();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as any);
    const ws = wb.worksheets[0];
    expect((ws.getRow(1).values as unknown[]).slice(1)).toEqual(['Sr#', 'Material Name', 'Unit', 'RFQ Quantity']);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Material List', 'Instructions']);
    expect(ws.actualRowCount).toBe(1); // only the header has values
    ws.getRow(2).values = [1, 'Carbon steel pipe 2" SCH 40', 'M', 120];
    ws.getRow(3).values = [2, 'Gate valve 2" 150#', 'EA', 4];
    const filled = Buffer.from(await wb.xlsx.writeBuffer());
    const res = await parseMaterialList({ originalname: 'filled.xlsx', buffer: filled, size: filled.length } as any);
    expect(res.errors).toEqual([]);
    expect(res.items).toEqual([
      { row: 2, itemCode: null, description: 'Carbon steel pipe 2" SCH 40', uom: 'M', quantity: 120 },
      { row: 3, itemCode: null, description: 'Gate valve 2" 150#', uom: 'EA', quantity: 4 },
    ]);
  });
});

describe('RFQ bid checklist (buyer-edited until issue)', () => {
  const T = RfqChecklistSection.TECHNICAL;
  const C = RfqChecklistSection.COMMERCIAL;

  it('keeps the keys of kept items and gives new items ITEM_<n>', () => {
    const out = RfqService.resolveChecklist([
      { key: 'DATASHEETS', section: T, label: ' Datasheets ' },
      { section: T, label: 'Test certificates' },
      { section: C, label: 'Bank guarantee' },
    ]);
    expect(out).toEqual([
      { key: 'DATASHEETS', section: T, label: 'Datasheets' },
      { key: 'ITEM_1', section: T, label: 'Test certificates' },
      { key: 'ITEM_2', section: C, label: 'Bank guarantee' },
    ]);
  });

  it('never reuses a key (a repeated or taken key becomes a new one)', () => {
    const out = RfqService.resolveChecklist([
      { key: 'ITEM_1', section: T, label: 'A' },
      { key: 'ITEM_1', section: T, label: 'B' },
    ]);
    expect(out.map((c) => c.key)).toEqual(['ITEM_1', 'ITEM_2']);
  });

  it('refuses an empty list, an empty item and the same item twice in a section', () => {
    expect(() => RfqService.resolveChecklist([])).toThrow(BadRequestException);
    expect(() => RfqService.resolveChecklist([{ section: T, label: '  ' }])).toThrow(/enter the item/);
    expect(() => RfqService.resolveChecklist([{ section: T, label: 'Warranty' }, { section: T, label: 'warranty' }])).toThrow(/listed twice/);
    expect(RfqService.resolveChecklist([{ section: T, label: 'Warranty' }, { section: C, label: 'Warranty' }])).toHaveLength(2);
  });

  it('the default checklist resolves unchanged', () => {
    expect(RfqService.resolveChecklist(RFQ_DEFAULT_CHECKLIST).map((c) => c.key)).toEqual(RFQ_DEFAULT_CHECKLIST.map((c) => c.key));
  });

  it("issue / response use the RFQ's own checklist, in order — or the default one for an RFQ that never stored its own", () => {
    const own = checklistTemplate({ checklist: [
      { id: 'b', section: C, key: 'ITEM_1', label: 'Bank guarantee', sequence: 2 },
      { id: 'a', section: T, key: 'DATASHEETS', label: 'Datasheets', sequence: 1 },
    ] } as never);
    expect(own.map((c) => c.key)).toEqual(['DATASHEETS', 'ITEM_1']);
    expect(checklistTemplate({ checklist: [] } as never)).toHaveLength(RFQ_DEFAULT_CHECKLIST.length);
  });
});
