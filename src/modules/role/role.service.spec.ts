import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { MasterSequenceKey } from 'src/common/services/master-code.service';
import { WorkflowAction, WorkflowEntityType } from '../workflow-tracking/enums/workflow-tracking.enums';
import { RoleService } from './role.service';
import { RoleType } from './enums/role-type.enum';
import { CreateRoleDto } from './dto/create-role.dto';
import { BUILT_IN_ROLES, RoleSeederService } from './role-seeder.service';

const ORG_A = '11111111-1111-4111-8111-111111111111';
const USER = 'admin@example.com';
const GUID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

/** A chainable query-builder double: getOne / getMany / getManyAndCount / getRawMany return what the test set. */
function qb(result: { one?: unknown; many?: unknown[]; total?: number; raw?: unknown[] } = {}) {
  const calls: Array<[string, unknown[]]> = [];
  const b: any = {};
  for (const m of ['where', 'andWhere', 'orWhere', 'orderBy', 'addOrderBy', 'skip', 'take', 'select', 'addSelect', 'groupBy']) {
    b[m] = jest.fn((...args: unknown[]) => { calls.push([m, args]); return b; });
  }
  b.getOne = jest.fn(async () => result.one ?? null);
  b.getMany = jest.fn(async () => result.many ?? []);
  b.getManyAndCount = jest.fn(async () => [result.many ?? [], result.total ?? (result.many ?? []).length]);
  b.getRawMany = jest.fn(async () => result.raw ?? []);
  b.calls = calls;
  return b;
}

function role(overrides: Record<string, unknown> = {}) {
  return {
    id: 21, guid: GUID, name: 'Site Buyer', is_active: 1, organizationId: ORG_A, code: '0012', roleType: RoleType.INTERNAL,
    isSystem: false, description: null, remarks: null, trackingId: null, isDeleted: false, deletedAt: null, deletedBy: null,
    createdBy: USER, updatedBy: USER, createdAt: new Date(), updatedAt: new Date(), ...overrides,
  };
}

function setup(opts: { nameClash?: unknown; found?: unknown; userCount?: number; list?: unknown[] } = {}) {
  const roleQbs: any[] = [];
  const roleRepo = {
    createQueryBuilder: jest.fn(() => {
      const b = qb({ one: opts.nameClash ?? null, many: opts.list ?? [], total: (opts.list ?? []).length });
      roleQbs.push(b);
      return b;
    }),
    findOne: jest.fn(async () => opts.found ?? null),
    save: jest.fn(async (r: unknown) => r),
  };
  const userRepo = {
    createQueryBuilder: jest.fn(() => qb({ raw: opts.userCount ? [{ roleId: 21, n: String(opts.userCount) }] : [] })),
    findOne: jest.fn(async () => ({ id: 'u1', first_name: 'Ada', last_name: 'Admin' })),
  };
  const saved: unknown[] = [];
  const masterCode = {
    withGeneratedCode: jest.fn(async (_org: string, _key: string, work: (code: string, qr: unknown) => unknown) =>
      work('0012', { manager: { create: (_e: unknown, v: unknown) => v, save: async (_e: unknown, v: any) => { saved.push(v); return { ...v, id: 99 }; } } })),
  };
  const workflow = { track: jest.fn(async () => undefined) };
  const logger = { error: jest.fn(), log: jest.fn(), warn: jest.fn() };
  const svc = new RoleService(roleRepo as any, userRepo as any, masterCode as any, logger as any, undefined, workflow as any, undefined);
  return { svc, roleRepo, userRepo, masterCode, workflow, saved, roleQbs };
}

describe('RoleService', () => {
  it('creates a role in the caller\'s organization with a generated code and a unique guid, and records CREATED', async () => {
    const { svc, masterCode, saved, workflow } = setup();
    const res = await svc.create(ORG_A, { name: '  Site Buyer ', roleType: RoleType.EXTERNAL }, USER);
    expect(masterCode.withGeneratedCode).toHaveBeenCalledWith(ORG_A, MasterSequenceKey.ROLE, expect.any(Function));
    expect(saved[0]).toMatchObject({ organizationId: ORG_A, code: '0012', name: 'Site Buyer', roleType: RoleType.EXTERNAL, is_active: 1, isSystem: false });
    expect((saved[0] as any).guid).toMatch(/^[0-9a-f-]{36}$/);
    expect(res).toMatchObject({ organizationId: ORG_A, code: '0012', isSystem: false, isActive: true });
    expect(workflow.track).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: '99', organizationId: ORG_A }),
      expect.objectContaining({ entityType: WorkflowEntityType.ROLE, action: WorkflowAction.CREATED, toStatus: 'ACTIVE' }));
  });

  it('reserves the built-in names and refuses a duplicate name in the organization (409)', async () => {
    const reserved = setup();
    await expect(reserved.svc.create(ORG_A, { name: 'procurementmanager', roleType: RoleType.INTERNAL }, USER)).rejects.toThrow(/built-in role name/);
    await expect(reserved.svc.create(ORG_A, { name: 'SuperAdmin', roleType: RoleType.INTERNAL }, USER)).rejects.toThrow(/built-in role name/);
    const own = setup({ nameClash: role() });
    await expect(own.svc.create(ORG_A, { name: 'Site Buyer', roleType: RoleType.INTERNAL }, USER)).rejects.toBeInstanceOf(ConflictException);
    expect(own.masterCode.withGeneratedCode).not.toHaveBeenCalled();
  });

  it('addresses roles by guid within the caller\'s organization (another organization\'s role is 404)', async () => {
    const { svc, roleRepo } = setup();
    await expect(svc.findOne(ORG_A, GUID)).rejects.toBeInstanceOf(NotFoundException);
    expect(roleRepo.findOne).toHaveBeenCalledWith({ where: { guid: GUID, organizationId: ORG_A, isDeleted: false } });
  });

  it('built-in roles: description can change, but not name, type or status, and they cannot be deleted', async () => {
    const builtIn = role({ name: 'ProcurementManager', isSystem: true, code: '0003' });
    const s = setup({ found: builtIn });
    const res = await s.svc.update(ORG_A, GUID, { description: 'Buys everything' }, USER);
    expect(res.description).toBe('Buys everything');
    await expect(setup({ found: role({ isSystem: true }) }).svc.update(ORG_A, GUID, { name: 'Buyer' }, USER)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(setup({ found: role({ isSystem: true }) }).svc.update(ORG_A, GUID, { isActive: false }, USER)).rejects.toThrow(/status/);
    await expect(setup({ found: role({ isSystem: true }) }).svc.remove(ORG_A, GUID, USER)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('keeps the code and the guid immutable', async () => {
    await expect(setup({ found: role() }).svc.update(ORG_A, GUID, { code: '0099' } as never, USER)).rejects.toThrow(/code/);
    await expect(setup({ found: role() }).svc.update(ORG_A, GUID, { guid: 'x' } as never, USER)).rejects.toThrow(/guid/);
  });

  it('refuses to change the role type while users have the role', async () => {
    const { svc } = setup({ found: role(), userCount: 3 });
    await expect(svc.update(ORG_A, GUID, { roleType: RoleType.EXTERNAL }, USER)).rejects.toThrow(/3 users have this role/);
  });

  it('records a status change when the role is deactivated', async () => {
    const { svc, workflow } = setup({ found: role() });
    const res = await svc.update(ORG_A, GUID, { isActive: false }, USER);
    expect(res.isActive).toBe(false);
    expect(workflow.track).toHaveBeenCalledWith(expect.anything(), expect.anything(),
      expect.objectContaining({ action: WorkflowAction.STATUS_CHANGED, fromStatus: 'ACTIVE', toStatus: 'INACTIVE' }));
  });

  it('soft-deletes an unused role and refuses one that is assigned (409)', async () => {
    await expect(setup({ found: role(), userCount: 2 }).svc.remove(ORG_A, GUID, USER)).rejects.toThrow(/assigned to 2 users/);
    const free = setup({ found: role() });
    await free.svc.remove(ORG_A, GUID, USER);
    expect(free.roleRepo.save).toHaveBeenCalledWith(expect.objectContaining({ isDeleted: true, is_active: 0, deletedBy: USER }));
    expect(free.workflow.track).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ action: WorkflowAction.DELETED }));
  });

  it('lists only the organization\'s roles, falling back to name for an unknown sort field', async () => {
    const { svc, roleQbs } = setup({ list: [role(), role({ id: 4, guid: 'g4', code: '0009', name: 'ExternalUser', roleType: RoleType.EXTERNAL, isSystem: true })] });
    const res = await svc.findAll(ORG_A, { sortBy: 'password', sortOrder: 'ASC', page: 1, limit: 20 });
    expect(res.total).toBe(2);
    expect(res.items[1]).toMatchObject({ isSystem: true, code: '0009', organizationId: ORG_A });
    const calls = roleQbs[0].calls;
    expect(calls.some(([m, a]: [string, unknown[]]) => m === 'andWhere' && String(a[0]) === 'r.organizationId = :organizationId')).toBe(true);
    expect(calls.find(([m]: [string]) => m === 'orderBy')[1][0]).toBe('r.name');
  });

  it('options can be limited to one role type', async () => {
    const { svc, roleQbs } = setup({ list: [role({ roleType: RoleType.EXTERNAL })] });
    const res = await svc.findOptions(ORG_A, { roleType: RoleType.EXTERNAL });
    expect(res[0]).toMatchObject({ roleType: RoleType.EXTERNAL, guid: GUID, code: '0012' });
    expect(roleQbs[0].calls.some(([m, a]: [string, unknown[]]) => m === 'andWhere' && String(a[0]).includes('roleType'))).toBe(true);
  });

  it('validates the create DTO: name and role type are required', async () => {
    const errors = await validate(plainToInstance(CreateRoleDto, { name: '', roleType: 'SOMETHING' }));
    expect(errors.map((e) => e.property).sort()).toEqual(['name', 'roleType']);
  });
});

describe('RoleSeederService', () => {
  it('gives an organization the built-in roles it lacks, each with a code, its organizationId and a new guid', async () => {
    const inserted: any[] = [];
    let seq = 0;
    const manager = {
      createQueryBuilder: jest.fn(() => qb({ many: [{ id: 1, name: 'OrganizationAdmin' }] })),
      create: (_e: unknown, v: unknown) => v,
      save: jest.fn(async (_e: unknown, v: any) => { inserted.push(v); return v; }),
    };
    const runner = {
      connect: jest.fn(), startTransaction: jest.fn(), commitTransaction: jest.fn(), rollbackTransaction: jest.fn(), release: jest.fn(),
      manager,
    };
    const dataSource = { createQueryRunner: () => runner };
    const masterCode = { generateCode: jest.fn(async () => String(++seq + 1).padStart(4, '0')) };
    const seeder = new RoleSeederService(dataSource as any, masterCode as any);
    const n = await seeder.seedOrganization(ORG_A);
    expect(n).toBe(BUILT_IN_ROLES.length - 1);
    expect(inserted.map((r) => r.name)).not.toContain('OrganizationAdmin');
    expect(inserted.map((r) => r.name)).not.toContain('SuperAdmin');
    expect(inserted[0]).toMatchObject({ organizationId: ORG_A, code: '0002', isSystem: true });
    expect(new Set(inserted.map((r) => r.guid)).size).toBe(inserted.length);
    expect(inserted.find((r) => r.name === 'ExternalUser')?.roleType).toBe(RoleType.EXTERNAL);
    expect(masterCode.generateCode).toHaveBeenCalledWith(runner, ORG_A, MasterSequenceKey.ROLE);
    expect(runner.commitTransaction).toHaveBeenCalled();
  });
});
