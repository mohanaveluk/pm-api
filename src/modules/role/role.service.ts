import {
  BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, OnApplicationBootstrap,
  OnModuleInit, Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Brackets, Repository } from 'typeorm';
import { v4 as uuidv4 } from 'uuid';
import { MasterCodeService, MasterSequenceKey } from 'src/common/services/master-code.service';
import { CustomLoggerService } from '../logger/custom-logger.service';
import { RoleEntity } from '../user/entity/roles.entity';
import { User } from '../user/entity/user.entity';
import { WorkflowTrackingService } from '../workflow-tracking/workflow-tracking.service';
import { WorkflowAction, WorkflowEntityType } from '../workflow-tracking/enums/workflow-tracking.enums';
import { NotificationService } from '../notification/notification.service';
import { RoleType } from './enums/role-type.enum';
import { CreateRoleDto } from './dto/create-role.dto';
import { UpdateRoleDto } from './dto/update-role.dto';
import { ROLE_SORT_FIELDS, RoleOptionsQueryDto, RoleQueryDto } from './dto/role-query.dto';
import { RoleListResponseDto, RoleOptionDto, RoleResponseDto } from './dto/role-response.dto';
import { RESERVED_ROLE_NAMES, RoleSeederService } from './role-seeder.service';

const SORT_COLUMNS: Record<(typeof ROLE_SORT_FIELDS)[number], string> = {
  name: 'r.name', code: 'r.code', roleType: 'r.roleType', createdAt: 'r.createdAt',
};

const blank = (v: string | null | undefined): string | null => (v ?? '').trim() || null;

/**
 * Role Master. Every role belongs to the organization of the administrator who
 * manages it (organizationId from the token) and has a generated code; roles
 * are addressed by their unique guid. The organization's built-in roles
 * (isSystem) can be described but not renamed, retyped, deactivated or
 * deleted — the application's permissions are written against their names.
 * Each role is internal (staff) or external (vendor-side users), which decides
 * where it can be assigned.
 */
@Injectable()
export class RoleService implements OnModuleInit, OnApplicationBootstrap {
  constructor(
    @InjectRepository(RoleEntity) private readonly roleRepo: Repository<RoleEntity>,
    @InjectRepository(User) private readonly userRepo: Repository<User>,
    private readonly masterCodeService: MasterCodeService,
    private readonly logger: CustomLoggerService,
    @Optional() private readonly seeder?: RoleSeederService,
    @Optional() private readonly workflow?: WorkflowTrackingService,
    @Optional() private readonly notifications?: NotificationService,
  ) {}

  /** A role step concerns the administrator who created the role (the actor is excluded automatically). */
  onModuleInit(): void {
    this.notifications?.registerWorkflowAudience([WorkflowEntityType.ROLE], async (event, manager) => {
      const role = await manager.findOne(RoleEntity, { where: { id: Number(event.entityId) } });
      if (!role?.createdBy) return [];
      const creator = await manager.findOne(User, { where: { email: role.createdBy, organizationId: event.organizationId } });
      return creator ? [creator.id] : [];
    });
  }

  /** Once at start-up: organizations get their own built-in roles (idempotent — see RoleSeederService). */
  async onApplicationBootstrap(): Promise<void> {
    if (!this.seeder) return;
    try {
      await this.seeder.convertSharedRoles();
    } catch (err) {
      this.logger.error(`Role conversion failed: ${err instanceof Error ? err.message : String(err)}`, err instanceof Error ? err.stack : String(err));
    }
  }

  async create(organizationId: string, dto: CreateRoleDto, actorEmail: string): Promise<RoleResponseDto> {
    if (!organizationId) throw new BadRequestException('Your account is not linked to an organization');
    const name = dto.name.trim();
    await this.assertNameFree(organizationId, name, null);
    const saved = await this.masterCodeService.withGeneratedCode(organizationId, MasterSequenceKey.ROLE, async (code, queryRunner) => {
      const role = queryRunner.manager.create(RoleEntity, {
        guid: uuidv4(),
        organizationId,
        code,
        name,
        roleType: dto.roleType,
        description: blank(dto.description),
        remarks: blank(dto.remarks),
        is_active: dto.isActive === false ? 0 : 1,
        isSystem: false,
        isDeleted: false,
        createdBy: actorEmail,
        updatedBy: actorEmail,
      });
      return queryRunner.manager.save(RoleEntity, role);
    }).catch((err) => this.rethrow(err, `create role "${name}"`));

    await this.track(saved, actorEmail, WorkflowAction.CREATED, null, this.statusOf(saved));
    return this.toResponse(saved, 0);
  }

  async findAll(organizationId: string, query: RoleQueryDto): Promise<RoleListResponseDto> {
    const { search, isActive, roleType, page = 1, limit = 20, sortBy = 'name', sortOrder = 'ASC' } = query;
    const qb = this.roleRepo.createQueryBuilder('r')
      .where('r.isDeleted = :no', { no: false })
      .andWhere('r.organizationId = :organizationId', { organizationId });
    const term = search?.trim();
    if (term) {
      const like = `%${term.toLowerCase().replace(/[\\%_]/g, '\\$&')}%`;
      qb.andWhere(new Brackets((w) => w
        .where('LOWER(r.name) LIKE :like', { like })
        .orWhere('LOWER(r.code) LIKE :like')
        .orWhere('LOWER(r.description) LIKE :like')));
    }
    if (isActive !== undefined) qb.andWhere('r.is_active = :active', { active: isActive ? 1 : 0 });
    if (roleType) qb.andWhere('r.roleType = :roleType', { roleType });

    const column = SORT_COLUMNS[sortBy as keyof typeof SORT_COLUMNS] ?? SORT_COLUMNS.name;
    qb.orderBy(column, sortOrder === 'DESC' ? 'DESC' : 'ASC')
      .addOrderBy('r.id', 'ASC')
      .skip((page - 1) * limit)
      .take(limit);

    const [rows, total] = await qb.getManyAndCount();
    const counts = await this.userCounts(organizationId, rows.map((r) => r.id));
    return {
      items: rows.map((r) => this.toResponse(r, counts.get(r.id) ?? 0)),
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  /** Active roles of the organization for the user screens, optionally of one type. */
  async findOptions(organizationId: string, query: RoleOptionsQueryDto): Promise<RoleOptionDto[]> {
    const qb = this.roleRepo.createQueryBuilder('r')
      .where('r.isDeleted = :no', { no: false })
      .andWhere('r.is_active = 1')
      .andWhere('r.organizationId = :organizationId', { organizationId })
      .orderBy('r.name', 'ASC');
    if (query.roleType) qb.andWhere('r.roleType = :roleType', { roleType: query.roleType });
    const rows = await qb.getMany();
    return rows.map((r) => ({
      id: r.id, guid: r.guid, code: r.code, name: r.name, roleType: r.roleType ?? RoleType.INTERNAL, isSystem: !!r.isSystem,
    }));
  }

  async findOne(organizationId: string, guid: string): Promise<RoleResponseDto> {
    const role = await this.load(organizationId, guid);
    const counts = await this.userCounts(organizationId, [role.id]);
    return this.toResponse(role, counts.get(role.id) ?? 0);
  }

  async update(organizationId: string, guid: string, dto: UpdateRoleDto, actorEmail: string): Promise<RoleResponseDto> {
    const role = await this.load(organizationId, guid);
    const raw = dto as Record<string, unknown>;
    if (raw.code !== undefined && raw.code !== role.code) {
      throw new ConflictException('The role code is server-generated and cannot be changed');
    }
    if (raw.guid !== undefined && raw.guid !== role.guid) {
      throw new ConflictException('The role guid cannot be changed');
    }
    if (role.isSystem) {
      const fixed: string[] = [];
      if (dto.name !== undefined && dto.name.trim() !== role.name) fixed.push('name');
      if (dto.roleType !== undefined && dto.roleType !== role.roleType) fixed.push('type');
      if (dto.isActive !== undefined && (dto.isActive ? 1 : 0) !== role.is_active) fixed.push('status');
      if (fixed.length) {
        throw new ForbiddenException(`"${role.name}" is a built-in role — its ${fixed.join(', ')} cannot change. You can edit its description and remarks.`);
      }
    }
    const userCount = (await this.userCounts(organizationId, [role.id])).get(role.id) ?? 0;
    if (dto.roleType !== undefined && dto.roleType !== role.roleType && userCount > 0) {
      throw new ConflictException(
        `${userCount} user${userCount === 1 ? ' has' : 's have'} this role — the role type cannot change while it is assigned.`,
      );
    }
    const fromStatus = this.statusOf(role);
    if (dto.name !== undefined && !role.isSystem) {
      const name = dto.name.trim();
      if (name.toLowerCase() !== role.name.toLowerCase()) await this.assertNameFree(organizationId, name, role.id);
      role.name = name;
    }
    if (dto.roleType !== undefined) role.roleType = dto.roleType;
    if (dto.description !== undefined) role.description = blank(dto.description);
    if (dto.remarks !== undefined) role.remarks = blank(dto.remarks);
    if (dto.isActive !== undefined) role.is_active = dto.isActive ? 1 : 0;
    role.updatedBy = actorEmail;

    const saved = await this.roleRepo.save(role).catch((err) => this.rethrow(err, `update role ${guid}`));
    const toStatus = this.statusOf(saved);
    await this.track(saved, actorEmail, fromStatus !== toStatus ? WorkflowAction.STATUS_CHANGED : WorkflowAction.UPDATED, fromStatus, toStatus);
    return this.toResponse(saved, userCount);
  }

  /** Soft delete — refused for built-in roles and while users still have the role. */
  async remove(organizationId: string, guid: string, actorEmail: string): Promise<void> {
    const role = await this.load(organizationId, guid);
    if (role.isSystem) throw new ForbiddenException(`"${role.name}" is a built-in role and cannot be deleted`);
    const userCount = (await this.userCounts(organizationId, [role.id])).get(role.id) ?? 0;
    if (userCount > 0) {
      throw new ConflictException(
        `Role "${role.name}" is assigned to ${userCount} user${userCount === 1 ? '' : 's'} — give them another role, or deactivate it instead.`,
      );
    }
    const fromStatus = this.statusOf(role);
    role.isDeleted = true;
    role.deletedAt = new Date();
    role.deletedBy = actorEmail;
    role.is_active = 0;
    role.updatedBy = actorEmail;
    await this.roleRepo.save(role);
    await this.track(role, actorEmail, WorkflowAction.DELETED, fromStatus, 'DELETED');
  }

  // ── helpers ──────────────────────────────────────────────────────

  /** A role of the caller's organization, by its guid (another organization's role is "not found"). */
  private async load(organizationId: string, guid: string): Promise<RoleEntity> {
    const role = await this.roleRepo.findOne({ where: { guid, organizationId, isDeleted: false } });
    if (!role) throw new NotFoundException('Role not found');
    return role;
  }

  /**
   * Names are unique (case-insensitive) within the organization, and the
   * built-in / platform names are reserved — permissions are granted by role
   * name, so a new role must never share one.
   */
  private async assertNameFree(organizationId: string, name: string, exceptId: number | null): Promise<void> {
    if (!name) throw new BadRequestException('Enter the role name');
    const reserved = RESERVED_ROLE_NAMES.find((n) => n.toLowerCase() === name.toLowerCase());
    if (reserved) throw new ConflictException(`"${reserved}" is a built-in role name — choose a different name`);
    const qb = this.roleRepo.createQueryBuilder('r')
      .where('LOWER(r.name) = :name', { name: name.toLowerCase() })
      .andWhere('r.isDeleted = :no', { no: false })
      .andWhere('r.organizationId = :organizationId', { organizationId });
    if (exceptId != null) qb.andWhere('r.id <> :exceptId', { exceptId });
    const clash = await qb.getOne();
    if (clash) throw new ConflictException(`A role named "${clash.name}" already exists`);
  }

  /** Users (of this organization) who have each role. */
  private async userCounts(organizationId: string, roleIds: number[]): Promise<Map<number, number>> {
    if (!roleIds.length) return new Map();
    const rows = await this.userRepo.createQueryBuilder('u')
      .select('u.role_id', 'roleId').addSelect('COUNT(*)', 'n')
      .where('u.role_id IN (:...roleIds)', { roleIds })
      .andWhere('u.organizationId = :organizationId', { organizationId })
      .andWhere('u.is_deleted = 0')
      .groupBy('u.role_id')
      .getRawMany<{ roleId: number; n: string }>();
    return new Map(rows.map((r) => [Number(r.roleId), Number(r.n)]));
  }

  private statusOf(role: RoleEntity): string {
    return role.is_active ? 'ACTIVE' : 'INACTIVE';
  }

  /** Records the step in workflow_events (assigning the role its trackingId first). Never throws. */
  private async track(role: RoleEntity, actorEmail: string, action: WorkflowAction, fromStatus: string | null, toStatus: string | null): Promise<void> {
    if (!this.workflow || !role.organizationId) return;
    try {
      const actor = actorEmail ? await this.userRepo.findOne({ where: { email: actorEmail, organizationId: role.organizationId } }) : null;
      // workflow.track updates the row by `id` — the numeric key, as text.
      const record = { id: String(role.id), organizationId: role.organizationId, trackingId: role.trackingId };
      await this.workflow.track(RoleEntity, record, {
        entityType: WorkflowEntityType.ROLE,
        entityReference: role.code ?? role.name,
        action,
        fromStatus,
        toStatus,
        comments: null,
        actor: {
          userId: actor?.id ?? null,
          name: actor ? [actor.first_name, actor.last_name].filter(Boolean).join(' ').trim() || actorEmail : actorEmail,
          email: actorEmail,
        },
        metadata: { roleGuid: role.guid, roleName: role.name, roleType: role.roleType },
      });
      role.trackingId = record.trackingId ?? role.trackingId;
    } catch (err) {
      this.logger.error(`Failed to record ${action} for role ${role.guid}: ${err instanceof Error ? err.message : String(err)}`,
        err instanceof Error ? err.stack : String(err));
    }
  }

  private toResponse(r: RoleEntity, userCount: number): RoleResponseDto {
    return {
      id: r.id,
      guid: r.guid,
      organizationId: r.organizationId ?? null,
      code: r.code ?? null,
      name: r.name,
      roleType: r.roleType ?? RoleType.INTERNAL,
      description: r.description ?? null,
      remarks: r.remarks ?? null,
      isActive: !!r.is_active,
      isSystem: !!r.isSystem,
      userCount,
      createdBy: r.createdBy ?? null,
      updatedBy: r.updatedBy ?? null,
      createdAt: r.createdAt ?? null,
      updatedAt: r.updatedAt ?? null,
    };
  }

  private rethrow(err: unknown, what: string): never {
    if (err instanceof ConflictException || err instanceof BadRequestException) throw err;
    this.logger.error(`Failed to ${what}: ${err instanceof Error ? err.message : String(err)}`, err instanceof Error ? err.stack : String(err));
    if ((err as { code?: string })?.code === 'ER_DUP_ENTRY') throw new ConflictException('A role with this code already exists in your organization');
    throw err;
  }
}
