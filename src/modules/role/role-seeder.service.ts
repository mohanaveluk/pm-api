import { Injectable, Optional } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { v4 as uuidv4 } from 'uuid';
import { MasterCodeService, MasterSequenceKey } from 'src/common/services/master-code.service';
import { RoleEntity } from '../user/entity/roles.entity';
import { CustomLoggerService } from '../logger/custom-logger.service';
import { RoleType } from './enums/role-type.enum';

/**
 * The built-in roles every organization gets (in code order: 0001, 0002, …).
 * The application's permissions are written against these names, so an
 * organization's copies can be described but not renamed, retyped,
 * deactivated or deleted. SuperAdmin is a platform role and is never copied
 * into an organization.
 */
export const BUILT_IN_ROLES: ReadonlyArray<{ name: string; roleType: RoleType; description: string }> = [
  { name: 'OrganizationAdmin',  roleType: RoleType.INTERNAL, description: 'Administers the organization: users, roles, masters and settings.' },
  { name: 'ProjectManager',     roleType: RoleType.INTERNAL, description: 'Manages projects, their teams and material requisitions.' },
  { name: 'ProcurementManager', roleType: RoleType.INTERNAL, description: 'Runs procurement: RFQs, vendor quotations and purchase orders.' },
  { name: 'DepartmentManager',  roleType: RoleType.INTERNAL, description: 'Manages a department and reviews its requisitions.' },
  { name: 'DisciplineLead',     roleType: RoleType.INTERNAL, description: 'Leads an engineering discipline; reviews technical requirements.' },
  { name: 'QAManager',          roleType: RoleType.INTERNAL, description: 'Quality assurance, inspection and compliance.' },
  { name: 'WarehouseManager',   roleType: RoleType.INTERNAL, description: 'Stores, stock and goods receipts.' },
  { name: 'User',               roleType: RoleType.INTERNAL, description: 'General internal user.' },
  { name: 'ExternalUser',       roleType: RoleType.EXTERNAL, description: 'Vendor-side user: acknowledges and answers RFQs.' },
  { name: 'Vendor',             roleType: RoleType.EXTERNAL, description: 'Vendor-side user.' },
  // External account of an authorized bid opener (Bid Opening Authorizers): no
  // access to the application beyond its own account and the bid openings it is authorized for.
  { name: 'BidOpener',          roleType: RoleType.EXTERNAL, description: 'External authorized participant in sealed bid openings.' },
];

/** Names no organization role may take (built-ins and the platform role). */
export const RESERVED_ROLE_NAMES = [...BUILT_IN_ROLES.map((r) => r.name), 'SuperAdmin'];

/**
 * Gives organizations their own copies of the built-in roles, each with the
 * organization's id and a generated code. Stateless — provided wherever an
 * organization is created (Organization module) and in the Role module.
 *
 * convertSharedRoles() (run once at start-up by RoleService) converts the roles that used to be shared by every
 * organization (idempotent): each organization gets its copies, its users are
 * moved onto them, and a shared row no user still points at is removed.
 * SuperAdmin stays shared (platform role); shared rows still used by users
 * who have no organization stay until those users get one.
 */
@Injectable()
export class RoleSeederService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly masterCodeService: MasterCodeService,
    @Optional() private readonly logger?: CustomLoggerService,
  ) {}

  /** Creates the built-in roles the organization does not have yet. Returns how many were created. */
  async seedOrganization(organizationId: string): Promise<number> {
    const runner = this.dataSource.createQueryRunner();
    await runner.connect();
    await runner.startTransaction();
    try {
      const created = await this.seedWith(runner.manager, organizationId, () =>
        this.masterCodeService.generateCode(runner, organizationId, MasterSequenceKey.ROLE));
      await runner.commitTransaction();
      return created;
    } catch (err) {
      await runner.rollbackTransaction();
      throw err;
    } finally {
      await runner.release();
    }
  }

  private async seedWith(manager: EntityManager, organizationId: string, nextCode: () => Promise<string>): Promise<number> {
    const existing = await manager.createQueryBuilder(RoleEntity, 'r')
      .select(['r.id', 'r.name'])
      .where('r.organizationId = :organizationId AND r.isDeleted = :no', { organizationId, no: false })
      .getMany();
    const have = new Set(existing.map((r) => r.name.toLowerCase()));
    let created = 0;
    for (const def of BUILT_IN_ROLES) {
      if (have.has(def.name.toLowerCase())) continue;
      await manager.save(RoleEntity, manager.create(RoleEntity, {
        guid: uuidv4(),
        organizationId,
        code: await nextCode(),
        name: def.name,
        roleType: def.roleType,
        description: def.description,
        remarks: null,
        is_active: 1,
        isSystem: true,
        isDeleted: false,
        createdBy: 'system',
        updatedBy: 'system',
      }));
      created += 1;
    }
    return created;
  }

  /** Per-organization copies for every organization, users moved onto them, unused shared rows removed. */
  async convertSharedRoles(): Promise<{ seeded: number; usersMoved: number; sharedRemoved: number }> {
    const orgs: Array<{ id: string }> = await this.dataSource.query('SELECT id FROM organizations');
    let seeded = 0;
    for (const org of orgs) seeded += await this.seedOrganization(org.id);

    const moved = await this.dataSource.query(`
      UPDATE \`user\` u
        JOIN roles g ON g.id = u.role_id AND g.organizationId IS NULL
        JOIN roles o ON o.organizationId = u.organizationId AND LOWER(o.name) = LOWER(g.name) AND o.is_deleted = 0
      SET u.role_id = o.id, u.role_guid = o.guid
      WHERE u.organizationId IS NOT NULL`);
    const removed = await this.dataSource.query(`
      DELETE g FROM roles g
      WHERE g.organizationId IS NULL AND g.name <> 'SuperAdmin'
        AND NOT EXISTS (SELECT 1 FROM \`user\` u WHERE u.role_id = g.id)`);
    const result = { seeded, usersMoved: Number(moved?.affectedRows ?? 0), sharedRemoved: Number(removed?.affectedRows ?? 0) };
    if (result.seeded || result.usersMoved || result.sharedRemoved) {
      this.logger?.log(`Roles converted to per-organization roles: ${JSON.stringify(result)}`, RoleSeederService.name);
    }
    return result;
  }
}
