import { BadRequestException } from '@nestjs/common';
import { Material } from '../material/entities/material.entity';
import { MaterialStatus } from '../material/enums/material-status.enum';
import { MaterialCategory } from '../material-category/entities/material-category.entity';
import { MaterialGroup } from '../material-group/entities/material-group.entity';
import { UnitOfMeasurement } from '../unit-of-measurement/entities/unit-of-measurement.entity';
import { RfqItemSource } from './enums/rfq.enums';
import { RfqMaterialLinkService, UploadedLine, unitKey } from './rfq-material-link.service';

const ORG = 'org-1';
const actor = { userId: 'u-1', email: 'buyer@x.test', name: 'Buyer' };

function fakeManager(seed: {
  materials?: Partial<Material>[]; categories?: Partial<MaterialCategory>[]; groups?: Partial<MaterialGroup>[]; uoms?: Partial<UnitOfMeasurement>[];
} = {}) {
  const tables = new Map<unknown, any[]>([
    [Material, [...(seed.materials ?? [])]],
    [MaterialCategory, [...(seed.categories ?? [])]],
    [MaterialGroup, [...(seed.groups ?? [])]],
    [UnitOfMeasurement, [...(seed.uoms ?? [])]],
  ]);
  const manager: any = {
    queryRunner: {},
    find: jest.fn(async (entity: unknown, opts?: { where?: Record<string, unknown> }) =>
      (tables.get(entity) ?? []).filter((r) => Object.entries(opts?.where ?? {})
        .every(([k, v]) => r[k] === undefined || r[k] === v))),
    create: jest.fn((_e: unknown, v: object) => ({ ...v })),
    save: jest.fn(async (entity: unknown, v: any) => { tables.get(entity)!.push(v); return v; }),
  };
  return { manager, tables };
}

function service() {
  let n = 0;
  const codes = { generateCode: jest.fn(async () => `GEN${String(++n).padStart(4, '0')}`), deriveCategoryPrefix: jest.fn(() => 'GEN') };
  let m = 0;
  const masterCodes = { generateCode: jest.fn(async () => String(++m).padStart(4, '0')) };
  const workflow = { track: jest.fn(async () => undefined) };
  return { svc: new RfqMaterialLinkService(codes as never, masterCodes as never, workflow as never), codes, workflow };
}

const line = (description: string, uom = 'Nos', itemCode = ''): UploadedLine =>
  ({ source: RfqItemSource.FILE_UPLOAD, materialId: null, itemCode, description, uom });

describe('RfqMaterialLinkService (uploaded material list → Material Master)', () => {
  it('links a line to an existing material by code, then by name (case / spacing ignored)', async () => {
    const { manager } = fakeManager({ materials: [
      { id: 'm1', code: 'PIP0001', shortDescription: 'Carbon steel pipe 2"', status: MaterialStatus.ACTIVE, organizationId: ORG },
      { id: 'm2', code: 'VAL0001', shortDescription: 'Gate Valve 4"', status: MaterialStatus.ACTIVE, organizationId: ORG },
    ] });
    const { svc, codes } = service();
    const lines = [line('anything', 'M', 'pip0001'), line('  gate   valve 4" ')];
    const added = await svc.link(manager, ORG, lines, actor, 'ANT0000001');
    expect(added).toEqual([]);
    expect(lines.map((l) => [l.materialId, l.itemCode])).toEqual([['m1', 'PIP0001'], ['m2', 'VAL0001']]);
    expect(codes.generateCode).not.toHaveBeenCalled();
  });

  it('adds a missing material (generated code, name, unit) under General / General, creating those and the unit when needed', async () => {
    const { manager, tables } = fakeManager({ uoms: [{ id: 'uom-nos', code: 'NOS', name: 'Numbers', symbol: 'No', isActive: true, organizationId: ORG }] });
    const { svc, workflow } = service();
    const lines = [line('Flange 4" RF', 'Nos'), line('Gasket spiral wound', 'Sets')];
    const added = await svc.link(manager, ORG, lines, actor, 'ANT0000002');

    expect(added.map((m) => m.code)).toEqual(['GEN0001', 'GEN0002']);
    expect(lines.map((l) => l.itemCode)).toEqual(['GEN0001', 'GEN0002']);
    expect(lines.every((l) => !!l.materialId)).toBe(true);
    const [flange, gasket] = added;
    expect(flange).toMatchObject({ shortDescription: 'Flange 4" RF', unitOfMeasurementId: 'uom-nos', status: MaterialStatus.ACTIVE });
    // "Sets" is not a unit yet: created once.
    const units = tables.get(UnitOfMeasurement)!;
    expect(units).toHaveLength(2);
    expect(gasket.unitOfMeasurementId).toBe(units[1].id);
    expect(tables.get(MaterialCategory)).toEqual([expect.objectContaining({ name: 'General' })]);
    expect(tables.get(MaterialGroup)).toEqual([expect.objectContaining({ name: 'General', materialCategoryId: tables.get(MaterialCategory)![0].id })]);
    // Recorded as Material Master steps, in the same transaction.
    expect(workflow.track).toHaveBeenCalledTimes(2);
    expect((workflow.track.mock.calls[0] as unknown[])[3]).toBe(manager);
  });

  it('reuses an existing General category / group', async () => {
    const { manager, tables } = fakeManager({
      categories: [{ id: 'cat', name: 'general', isActive: true, organizationId: ORG }],
      groups: [{ id: 'grp', name: 'General', materialCategoryId: 'cat', isActive: true, organizationId: ORG }],
    });
    const { svc } = service();
    const [m] = await svc.link(manager, ORG, [line('Bolt M16', 'Nos')], actor, null);
    expect(m).toMatchObject({ materialCategoryId: 'cat', materialGroupId: 'grp' });
    expect(tables.get(MaterialCategory)).toHaveLength(1);
  });

  it('refuses the same material twice and an inactive match', async () => {
    const { manager } = fakeManager({ materials: [
      { id: 'm1', code: 'PIP0001', shortDescription: 'Pipe', status: MaterialStatus.ACTIVE, organizationId: ORG },
      { id: 'm9', code: 'OLD0001', shortDescription: 'Old valve', status: MaterialStatus.INACTIVE, organizationId: ORG },
    ] });
    const { svc } = service();
    await expect(svc.link(manager, ORG, [line('Pipe'), line('x', 'M', 'PIP0001')], actor, null)).rejects.toThrow(/already on line 1/);
    await expect(svc.link(manager, ORG, [line('Old valve')], actor, null)).rejects.toThrow(BadRequestException);
  });

  it('leaves other lines and skipped lines (a PDF lump sum) alone', async () => {
    const { manager } = fakeManager();
    const { svc } = service();
    const lump = line('Quotation as per the attached material list (list.pdf)', 'LOT');
    const master = { ...line('Pipe'), source: RfqItemSource.MATERIAL_MASTER, materialId: 'mm' };
    const added = await svc.link(manager, ORG, [lump, master], actor, null, (l) => l === lump);
    expect(added).toEqual([]);
    expect(lump.materialId).toBeNull();
    expect(master.materialId).toBe('mm');
  });

  it('compares units like the Material Master import (plural / case)', () => {
    expect(unitKey(' Meters ')).toBe(unitKey('meter'));
    expect(unitKey('Nos')).toBe(unitKey('NOS'));
    expect(unitKey('Boxes')).toBe(unitKey('box'));
  });
});
