import {
  BadRequestException, ConflictException, Injectable, NotFoundException, OnModuleInit, Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Brackets, DataSource, EntityManager, In, Repository } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { v4 as uuidv4 } from 'uuid';
import { EmailService } from 'src/shared/email/email.service';
import { EmailType } from 'src/shared/email/enums/email.enums';
import {
  authorizedUserActivationSubject, authorizedUserActivationTemplate, bidOpeningAuthorizationSubject,
  bidOpeningAuthorizationTemplate,
} from 'src/shared/email/templates/bid-opening-authorizer-templates';
import { CustomLoggerService } from '../logger/custom-logger.service';
import { NotificationService } from '../notification/notification.service';
import { WorkflowTrackingService } from '../workflow-tracking/workflow-tracking.service';
import { WorkflowAction, WorkflowEntityType } from '../workflow-tracking/enums/workflow-tracking.enums';
import { Project } from '../project/entities/project.entity';
import { ProjectStatus } from '../project/enums/project.enums';
import { User } from '../user/entity/user.entity';
import { RoleEntity } from '../user/entity/roles.entity';
import { BidOpeningAuthorization } from './entities/bid-opening-authorization.entity';
import { BidOpeningAuthorizedUser } from './entities/bid-opening-authorized-user.entity';
import { AuthorizedUserAccount } from './entities/authorized-user-account.entity';
import {
  ACTIVATION_TOKEN_HOURS, AuthorizationStatus, AuthorizedUserStatus, AuthorizedUserType, BID_OPENER_ROLE,
  DEFAULT_MINIMUM_PARTICIPANTS, InvitationStatus, RECOMMENDED_INTERNAL_ROLES,
} from './enums/bid-opening.enums';
import {
  AUTHORIZATION_SORT_FIELDS, AuthorizationListResponseDto, AuthorizationProjectOptionDto, AuthorizationQueryDto,
  AuthorizationResponseDto, AuthorizationSettingsDto, AuthorizedUserResponseDto, AuthorizedUsersDto, CreateAuthorizationDto,
  EligibleUsersDto, NewExternalUserDto, UpdateAuthorizationDto,
} from './dto/bid-opening-authorizers.dto';
import { addHours, newToken, unusablePassword } from './authorized-user-tokens';

export interface AuthorizerActor {
  userId: string;
  email: string;
  name: string;
}

/** Projects that can take an authorization (not finished or cancelled). */
const ASSIGNABLE_PROJECT_STATUSES = [ProjectStatus.PLANNED, ProjectStatus.ACTIVE, ProjectStatus.ON_HOLD];

const SORT_COLUMNS: Record<(typeof AUTHORIZATION_SORT_FIELDS)[number], string> = {
  projectCode: 'p.code', projectName: 'p.projectName', clientName: 'c.clientName', status: 'a.status', createdAt: 'a.createdAt',
};

const today = (): string => new Date().toISOString().slice(0, 10);
const fullName = (u: Pick<User, 'first_name' | 'last_name' | 'email'>): string =>
  [u.first_name, u.last_name].filter(Boolean).join(' ').trim() || u.email;
const blank = (v: string | null | undefined): string | null => (v ?? '').trim() || null;

/**
 * Whether an external user (is_internal = 0) can sign in to an opening now.
 * One invited here (with an authorized account) must have activated it; one
 * created in User Management needs an active, verified account.
 */
export const externalReady = (
  user: Pick<User, 'is_active' | 'is_deleted' | 'is_email_verified'> | null | undefined,
  account: Pick<AuthorizedUserAccount, 'activatedAt'> | null | undefined,
): boolean => !!user && user.is_active === 1 && !user.is_deleted && (account ? !!account.activatedAt : !!user.is_email_verified);

/** Users the post-commit step emails. */
interface Invite { row: BidOpeningAuthorizedUser; user: User; activationToken: string | null; activationExpiry: Date | null }

/**
 * Bid Opening Authorizers: who may take part in opening the sealed bids of a
 * project, and how many of them an opening needs. One live authorization per
 * project; many users per project and many projects per user. Internal users
 * are existing company accounts; external people get a BidOpener account
 * (is_internal = 0) that they activate themselves from a single-use emailed
 * link — no password is ever generated for them or sent by email.
 *
 * Assignment alone proves nothing about an opening: the quorum is enforced
 * when the bids are opened (BidOpeningSessionService), against the people who
 * sign in to that opening.
 */
@Injectable()
export class BidOpeningAuthorizersService implements OnModuleInit {
  constructor(
    @InjectRepository(BidOpeningAuthorization) private readonly authRepo: Repository<BidOpeningAuthorization>,
    @InjectRepository(BidOpeningAuthorizedUser) private readonly userAuthRepo: Repository<BidOpeningAuthorizedUser>,
    @InjectRepository(AuthorizedUserAccount) private readonly accountRepo: Repository<AuthorizedUserAccount>,
    @InjectRepository(Project) private readonly projectRepo: Repository<Project>,
    @InjectRepository(User) private readonly userRepo: Repository<User>,
    @InjectRepository(RoleEntity) private readonly roleRepo: Repository<RoleEntity>,
    private readonly dataSource: DataSource,
    private readonly emailService: EmailService,
    private readonly logger: CustomLoggerService,
    @Optional() private readonly workflow?: WorkflowTrackingService,
    @Optional() private readonly notifications?: NotificationService,
  ) {}

  /** A step concerns the administrator who created the authorization (the actor is excluded). */
  onModuleInit(): void {
    this.notifications?.registerWorkflowAudience([WorkflowEntityType.BID_OPENING_AUTHORIZATION], async (event, manager) => {
      const a = await manager.findOne(BidOpeningAuthorization, { where: { id: event.entityId } });
      if (!a?.createdBy) return [];
      const creator = await manager.findOne(User, { where: { email: a.createdBy, organizationId: event.organizationId } });
      return creator ? [creator.id] : [];
    });
  }

  // ── Reading ──────────────────────────────────────────────────────

  async findAll(organizationId: string, query: AuthorizationQueryDto): Promise<AuthorizationListResponseDto> {
    const { search, client, userType, status, page = 1, limit = 20, sortBy = 'createdAt', sortOrder = 'DESC' } = query;
    const qb = this.authRepo.createQueryBuilder('a')
      .innerJoinAndSelect('a.project', 'p')
      .leftJoinAndSelect('p.client', 'c')
      .where('a.organizationId = :organizationId', { organizationId })
      .andWhere('a.isDeleted = :no', { no: false });
    const like = (t: string) => `%${t.toLowerCase().replace(/[\\%_]/g, '\\$&')}%`;
    if (search?.trim()) {
      qb.andWhere(new Brackets((w) => w.where('LOWER(p.code) LIKE :s', { s: like(search.trim()) }).orWhere('LOWER(p.projectName) LIKE :s')));
    }
    if (client?.trim()) {
      qb.andWhere(new Brackets((w) => w.where('LOWER(c.clientName) LIKE :c', { c: like(client.trim()) }).orWhere('LOWER(c.code) LIKE :c')));
    }
    if (status) qb.andWhere('a.status = :status', { status });
    if (userType) {
      qb.andWhere(`EXISTS (SELECT 1 FROM bid_opening_authorized_users u
        WHERE u.authorizationId = a.id AND u.userType = :userType AND u.status = :active)`, { userType, active: AuthorizedUserStatus.ACTIVE });
    }
    qb.orderBy(SORT_COLUMNS[sortBy] ?? SORT_COLUMNS.createdAt, sortOrder === 'ASC' ? 'ASC' : 'DESC')
      .addOrderBy('a.id', 'ASC')
      .skip((page - 1) * limit)
      .take(limit);
    const [rows, total] = await qb.getManyAndCount();
    const users = await this.loadUsers(rows.map((r) => r.id));
    return {
      items: await Promise.all(rows.map((a) => this.toResponse(a, users.get(a.id) ?? []))),
      total, page, limit, totalPages: Math.ceil(total / limit),
    };
  }

  async findOne(organizationId: string, id: string): Promise<AuthorizationResponseDto> {
    const a = await this.loadOrThrow(organizationId, id);
    return this.toResponse(a, (await this.loadUsers([a.id])).get(a.id) ?? []);
  }

  async findByProject(organizationId: string, projectId: string): Promise<AuthorizationResponseDto | null> {
    const a = await this.authRepo.findOne({
      where: { organizationId, projectId, isDeleted: false }, relations: { project: { client: true } },
    });
    return a ? this.toResponse(a, (await this.loadUsers([a.id])).get(a.id) ?? []) : null;
  }

  /** Projects for the drawer's dropdown: assignable ones, flagged when already authorized. */
  async projectOptions(organizationId: string, search?: string): Promise<AuthorizationProjectOptionDto[]> {
    const qb = this.projectRepo.createQueryBuilder('p')
      .leftJoinAndSelect('p.client', 'c')
      .where('p.organizationId = :organizationId', { organizationId })
      .andWhere('p.isDeleted = :no', { no: false })
      .andWhere('p.status IN (:...statuses)', { statuses: ASSIGNABLE_PROJECT_STATUSES })
      .orderBy('p.code', 'ASC')
      .take(500);
    if (search?.trim()) {
      const s = `%${search.trim().toLowerCase().replace(/[\\%_]/g, '\\$&')}%`;
      qb.andWhere(new Brackets((w) => w.where('LOWER(p.code) LIKE :s', { s }).orWhere('LOWER(p.projectName) LIKE :s')));
    }
    const projects = await qb.getMany();
    const live = projects.length
      ? await this.authRepo.find({ where: { organizationId, isDeleted: false, projectId: In(projects.map((p) => p.id)) }, select: { id: true, projectId: true } })
      : [];
    const byProject = new Map(live.map((a) => [a.projectId, a.id]));
    return projects.map((p) => ({
      id: p.id, code: p.code, projectName: p.projectName, status: p.status,
      clientId: p.clientId ?? null, clientCode: p.client?.code ?? null, clientName: p.client?.clientName ?? null,
      authorizationId: byProject.get(p.id) ?? null,
    }));
  }

  /**
   * Active internal users and the organization's external users (is_internal = 0 —
   * created in User Management, or invited here earlier), flagged when already
   * authorized on the project. A deactivated external user is listed only while
   * their invitation is still pending activation.
   */
  async eligibleUsers(organizationId: string, projectId: string | null): Promise<EligibleUsersDto> {
    const assigned = new Set<string>();
    if (projectId) {
      const rows = await this.userAuthRepo.createQueryBuilder('u')
        .innerJoin('u.authorization', 'a')
        .select('u.userId', 'userId')
        .where('u.projectId = :projectId AND u.status = :active AND a.isDeleted = 0 AND a.organizationId = :organizationId', {
          projectId, active: AuthorizedUserStatus.ACTIVE, organizationId,
        })
        .getRawMany<{ userId: string }>();
      rows.forEach((r) => assigned.add(r.userId));
    }
    const internal = await this.userRepo.find({
      where: { organizationId, is_internal: 1, is_active: 1, is_deleted: false },
      relations: { role: true },
      order: { first_name: 'ASC', last_name: 'ASC' },
    });
    const externalUsers = await this.userRepo.find({
      where: { organizationId, is_internal: 0, is_deleted: false },
      relations: { role: true },
    });
    const accounts = externalUsers.length
      ? await this.accountRepo.find({ where: { organizationId, userId: In(externalUsers.map((u) => u.id)) } })
      : [];
    const accountOf = new Map(accounts.map((x) => [x.userId, x]));
    return {
      internal: internal
        .map((u) => ({
          id: u.id, name: fullName(u), email: u.email, position: u.position || null, roleName: u.role?.name ?? null,
          recommended: RECOMMENDED_INTERNAL_ROLES.includes(u.role?.name ?? ''), alreadyAssigned: assigned.has(u.id),
        }))
        .sort((a, b) => Number(b.recommended) - Number(a.recommended) || a.name.localeCompare(b.name)),
      external: externalUsers
        .filter((u) => u.is_active === 1 || (accountOf.has(u.id) && !accountOf.get(u.id)!.activatedAt))
        .map((u) => {
          const acc = accountOf.get(u.id) ?? null;
          return {
            id: u.id, name: fullName(u), email: u.email, companyName: acc?.companyName ?? null,
            designation: acc?.designation ?? (u.position || null), roleName: u.role?.name ?? null,
            accountActive: externalReady(u, acc), alreadyAssigned: assigned.has(u.id),
          };
        })
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
  }

  // ── Changing ─────────────────────────────────────────────────────

  async create(organizationId: string, dto: CreateAuthorizationDto, actor: AuthorizerActor): Promise<AuthorizationResponseDto> {
    const settings = this.resolveSettings(dto, null);
    const invites: Invite[] = [];
    const saved = await this.dataSource.transaction(async (manager) => {
      // The project row is locked so two administrators cannot both create its authorization.
      const project = await manager.findOne(Project, {
        where: { id: dto.projectId, organizationId, isDeleted: false }, lock: { mode: 'pessimistic_write' },
      });
      if (!project) throw new BadRequestException('Select a valid project');
      if (!ASSIGNABLE_PROJECT_STATUSES.includes(project.status)) {
        throw new BadRequestException(`Project ${project.code} is ${project.status.toLowerCase()} — choose an active project`);
      }
      const existing = await manager.findOne(BidOpeningAuthorization, { where: { organizationId, projectId: project.id, isDeleted: false } });
      if (existing) throw new ConflictException(`Project ${project.code} already has bid opening authorizers — edit them instead`);

      const people = await this.resolvePeople(manager, organizationId, dto, actor);
      if (!people.length) throw new BadRequestException('Select at least one internal or external user');
      const a = await manager.save(BidOpeningAuthorization, manager.create(BidOpeningAuthorization, {
        organizationId, projectId: project.id, ...settings, createdBy: actor.email, updatedBy: actor.email,
      }));
      for (const p of people) invites.push(await this.addUser(manager, a, p, actor));
      return a;
    });
    await this.track(saved, actor, WorkflowAction.CREATED, null, saved.status, {
      users: invites.map((i) => i.user.email), notifyUserIds: invites.filter((i) => i.user.is_internal === 1).map((i) => i.user.id),
    });
    await this.sendInvites(saved, invites, actor);
    return this.findOne(organizationId, saved.id);
  }

  async update(organizationId: string, id: string, dto: UpdateAuthorizationDto, actor: AuthorizerActor): Promise<AuthorizationResponseDto> {
    const current = await this.loadOrThrow(organizationId, id);
    const settings = this.resolveSettings(dto, current);
    const invites: Invite[] = [];
    const revoked: string[] = [];
    const listGiven = dto.internalUserIds !== undefined || dto.externalUserIds !== undefined || dto.newExternalUsers !== undefined;
    await this.dataSource.transaction(async (manager) => {
      const a = await manager.findOne(BidOpeningAuthorization, { where: { id, organizationId, isDeleted: false }, lock: { mode: 'pessimistic_write' } });
      if (!a) throw new NotFoundException('Authorization not found');
      Object.assign(a, settings, { updatedBy: actor.email });
      await manager.save(BidOpeningAuthorization, a);
      if (!listGiven) return;
      const people = await this.resolvePeople(manager, organizationId, dto, actor);
      if (!people.length) throw new BadRequestException('Keep at least one authorized user — or deactivate the authorization');
      const keep = new Set(people.map((p) => p.user.id));
      const rows = await manager.find(BidOpeningAuthorizedUser, { where: { authorizationId: a.id } });
      for (const row of rows) {
        if (!keep.has(row.userId) && row.status === AuthorizedUserStatus.ACTIVE) {
          await manager.update(BidOpeningAuthorizedUser, { id: row.id }, {
            status: AuthorizedUserStatus.INACTIVE, deactivatedBy: actor.email, deactivatedAt: new Date(),
          });
          revoked.push(row.email);
        }
      }
      for (const p of people) {
        const row = rows.find((r) => r.userId === p.user.id);
        if (row?.status === AuthorizedUserStatus.ACTIVE) {
          await manager.update(BidOpeningAuthorizedUser, { id: row.id }, { validFrom: a.validFrom, validUntil: a.validUntil });
          continue;
        }
        invites.push(await this.addUser(manager, a, p, actor, row ?? null));
      }
    });
    const fresh = await this.loadOrThrow(organizationId, id);
    const statusChanged = current.status !== fresh.status;
    await this.track(fresh, actor, statusChanged ? WorkflowAction.STATUS_CHANGED : WorkflowAction.UPDATED, current.status, fresh.status, {
      added: invites.map((i) => i.user.email), revoked,
      notifyUserIds: invites.filter((i) => i.user.is_internal === 1).map((i) => i.user.id),
    });
    await this.sendInvites(fresh, invites, actor);
    return this.findOne(organizationId, id);
  }

  /** Adds users to the project's authorization (creating the authorization with default settings when there is none). */
  async assignUsers(organizationId: string, projectId: string, dto: AuthorizedUsersDto, actor: AuthorizerActor): Promise<AuthorizationResponseDto> {
    const existing = await this.authRepo.findOne({ where: { organizationId, projectId, isDeleted: false } });
    if (!existing) return this.create(organizationId, { ...dto, projectId }, actor);
    const current = (await this.loadUsers([existing.id])).get(existing.id) ?? [];
    const activeInternal = current.filter((u) => u.status === AuthorizedUserStatus.ACTIVE && u.userType === AuthorizedUserType.INTERNAL).map((u) => u.userId);
    const activeExternal = current.filter((u) => u.status === AuthorizedUserStatus.ACTIVE && u.userType === AuthorizedUserType.EXTERNAL).map((u) => u.userId);
    return this.update(organizationId, existing.id, {
      internalUserIds: [...new Set([...activeInternal, ...(dto.internalUserIds ?? [])])],
      externalUserIds: [...new Set([...activeExternal, ...(dto.externalUserIds ?? [])])],
      newExternalUsers: dto.newExternalUsers ?? [],
    }, actor);
  }

  async changeStatus(organizationId: string, id: string, status: AuthorizationStatus, actor: AuthorizerActor): Promise<AuthorizationResponseDto> {
    const a = await this.loadOrThrow(organizationId, id);
    if (a.status === status) return this.findOne(organizationId, id);
    const from = a.status;
    await this.authRepo.update({ id: a.id }, { status, updatedBy: actor.email });
    a.status = status;
    await this.track(a, actor, WorkflowAction.STATUS_CHANGED, from, status, null);
    return this.findOne(organizationId, id);
  }

  /** Revokes one user's authorization (the row is kept for the history). */
  async revokeUser(organizationId: string, id: string, assignmentId: string, actor: AuthorizerActor): Promise<AuthorizationResponseDto> {
    const a = await this.loadOrThrow(organizationId, id);
    const row = await this.userAuthRepo.findOne({ where: { id: assignmentId, authorizationId: a.id } });
    if (!row) throw new NotFoundException('Authorized user not found');
    if (row.status !== AuthorizedUserStatus.INACTIVE) {
      await this.userAuthRepo.update({ id: row.id }, { status: AuthorizedUserStatus.INACTIVE, deactivatedBy: actor.email, deactivatedAt: new Date() });
      await this.track(a, actor, WorkflowAction.UNASSIGNED, null, null, { user: row.email });
    }
    return this.findOne(organizationId, id);
  }

  /** Sends the email again: a fresh activation link for an external account not activated yet, otherwise the authorization notice. */
  async resendInvitation(organizationId: string, id: string, assignmentId: string, actor: AuthorizerActor): Promise<AuthorizationResponseDto> {
    const a = await this.loadOrThrow(organizationId, id);
    const row = await this.userAuthRepo.findOne({ where: { id: assignmentId, authorizationId: a.id }, relations: { user: true } });
    if (!row) throw new NotFoundException('Authorized user not found');
    if (row.status !== AuthorizedUserStatus.ACTIVE) throw new ConflictException('This authorization is revoked — add the user again first');
    let token: string | null = null;
    let expiry: Date | null = null;
    if (row.userType === AuthorizedUserType.EXTERNAL) {
      const account = await this.accountRepo.findOne({ where: { userId: row.userId } });
      if (account && !account.activatedAt) {
        const t = newToken();
        expiry = addHours(new Date(), ACTIVATION_TOKEN_HOURS);
        await this.accountRepo.update({ id: account.id }, { activationTokenHash: t.hash, activationTokenExpiry: expiry, activationSentAt: new Date() });
        token = t.raw;
      }
    }
    await this.sendInvites(a, [{ row, user: row.user, activationToken: token, activationExpiry: expiry }], actor, !!token);
    return this.findOne(organizationId, id);
  }

  /** Soft delete; every user's authorization ends with it. */
  async remove(organizationId: string, id: string, actor: AuthorizerActor): Promise<void> {
    const a = await this.loadOrThrow(organizationId, id);
    const now = new Date();
    await this.dataSource.transaction(async (manager) => {
      await manager.update(BidOpeningAuthorization, { id: a.id }, {
        isDeleted: true, deletedAt: now, deletedBy: actor.email, status: AuthorizationStatus.INACTIVE, updatedBy: actor.email,
      });
      await manager.createQueryBuilder().update(BidOpeningAuthorizedUser)
        .set({ status: AuthorizedUserStatus.INACTIVE, deactivatedBy: actor.email, deactivatedAt: now })
        .where('authorizationId = :id AND status = :active', { id: a.id, active: AuthorizedUserStatus.ACTIVE })
        .execute();
    });
    await this.track(a, actor, WorkflowAction.DELETED, a.status, 'DELETED', null);
  }

  // ── Helpers ──────────────────────────────────────────────────────

  private resolveSettings(dto: Partial<AuthorizationSettingsDto>, current: BidOpeningAuthorization | null) {
    const validFrom = dto.validFrom ?? current?.validFrom ?? today();
    const validUntil = dto.validUntil !== undefined ? dto.validUntil : current?.validUntil ?? null;
    if (validUntil && validUntil < validFrom) throw new BadRequestException('Authorization Valid Until must be on or after Valid From');
    const minimum = dto.minimumRequiredParticipants ?? current?.minimumRequiredParticipants ?? DEFAULT_MINIMUM_PARTICIPANTS;
    return {
      minimumRequiredParticipants: minimum,
      requireMinimumParticipants: dto.requireMinimumParticipants ?? current?.requireMinimumParticipants ?? true,
      requireAllAssignedUsers: dto.requireAllAssignedUsers ?? current?.requireAllAssignedUsers ?? false,
      validFrom,
      validUntil,
      status: dto.status ?? current?.status ?? AuthorizationStatus.ACTIVE,
      remarks: dto.remarks !== undefined ? blank(dto.remarks) : current?.remarks ?? null,
    };
  }

  /** The users of the request: valid internal users, existing external accounts and new external people (accounts created). */
  private async resolvePeople(
    manager: EntityManager, organizationId: string, dto: AuthorizedUsersDto, actor: AuthorizerActor,
  ): Promise<Array<{ user: User; type: AuthorizedUserType; newAccount: { token: string; expiry: Date } | null }>> {
    const out: Array<{ user: User; type: AuthorizedUserType; newAccount: { token: string; expiry: Date } | null }> = [];
    const internalIds = dto.internalUserIds ?? [];
    if (internalIds.length) {
      const users = await manager.find(User, { where: { id: In(internalIds), organizationId, is_deleted: false } });
      for (const id of internalIds) {
        const u = users.find((x) => x.id === id);
        if (!u) throw new BadRequestException('A selected internal user was not found');
        if (u.is_internal !== 1) throw new BadRequestException(`${u.email} is an external account — select it under External Users`);
        if (u.is_active !== 1) throw new BadRequestException(`${fullName(u)} is not an active user`);
        out.push({ user: u, type: AuthorizedUserType.INTERNAL, newAccount: null });
      }
    }
    const externalIds = dto.externalUserIds ?? [];
    if (externalIds.length) {
      const users = await manager.find(User, { where: { id: In(externalIds), organizationId, is_deleted: false } });
      const accounts = await manager.find(AuthorizedUserAccount, { where: { userId: In(externalIds), organizationId } });
      for (const id of externalIds) {
        const u = users.find((x) => x.id === id);
        if (!u) throw new BadRequestException('A selected external user was not found');
        if (u.is_internal !== 0) throw new BadRequestException(`${u.email} is an internal user — select them under Internal Users`);
        // Invited here but not activated yet: kept (they get a fresh link). Otherwise the account must be active.
        const pending = accounts.some((x) => x.userId === id && !x.activatedAt);
        if (u.is_active !== 1 && !pending) throw new BadRequestException(`${fullName(u)} is not an active user`);
        out.push({ user: u, type: AuthorizedUserType.EXTERNAL, newAccount: null });
      }
    }
    for (const person of dto.newExternalUsers ?? []) {
      out.push(await this.createExternalAccount(manager, organizationId, person, actor));
    }
    const seen = new Set<string>();
    for (const p of out) {
      if (seen.has(p.user.id)) throw new BadRequestException(`${p.user.email} is selected twice`);
      seen.add(p.user.id);
    }
    return out;
  }

  /**
   * A new external person: a BidOpener account (external, inactive, email not
   * verified, unusable random password) plus the hashed single-use activation
   * token. An email that already has an account is refused — except one of
   * this organization's external authorized accounts, which is reused.
   */
  private async createExternalAccount(manager: EntityManager, organizationId: string, p: NewExternalUserDto, actor: AuthorizerActor) {
    const email = p.email.trim().toLowerCase();
    const existing = await manager.findOne(User, { where: { email } });
    if (existing) {
      const acc = existing.organizationId === organizationId ? await manager.findOne(AuthorizedUserAccount, { where: { userId: existing.id } }) : null;
      if (acc && !existing.is_deleted) return { user: existing, type: AuthorizedUserType.EXTERNAL, newAccount: null };
      throw new ConflictException(existing.is_internal === 1 && existing.organizationId === organizationId
        ? `${email} belongs to an internal user — select them under Internal Users`
        : `${email} already has an account that cannot be used as an external bid opener`);
    }
    const role = await manager.findOne(RoleEntity, { where: { organizationId, name: BID_OPENER_ROLE, isDeleted: false } });
    if (!role) throw new ConflictException('The BidOpener role is missing for your organization — restart the API so the built-in roles are seeded');
    const [first, ...rest] = p.fullName.trim().split(/\s+/);
    const user = await manager.save(User, manager.create(User, {
      first_name: first,
      last_name: rest.join(' ') || null,
      email,
      password: await bcrypt.hash(unusablePassword(), 10),
      mobile: blank(p.mobile),
      position: blank(p.designation),
      uguid: uuidv4(),
      role,
      role_guid: role.guid,
      organizationId,
      is_internal: 0,
      is_active: 0,
      is_email_verified: false,
      created_at: new Date(),
    } as Partial<User>));
    const t = newToken();
    const expiry = addHours(new Date(), ACTIVATION_TOKEN_HOURS);
    await manager.save(AuthorizedUserAccount, manager.create(AuthorizedUserAccount, {
      userId: user.id, organizationId, companyName: blank(p.companyName), designation: blank(p.designation), country: blank(p.country),
      activationTokenHash: t.hash, activationTokenExpiry: expiry, activationSentAt: new Date(), createdBy: actor.email,
    }));
    return { user, type: AuthorizedUserType.EXTERNAL, newAccount: { token: t.raw, expiry } };
  }

  private async addUser(
    manager: EntityManager, a: BidOpeningAuthorization,
    p: { user: User; type: AuthorizedUserType; newAccount: { token: string; expiry: Date } | null },
    actor: AuthorizerActor, existingRow: BidOpeningAuthorizedUser | null = null,
  ): Promise<Invite> {
    const account = p.type === AuthorizedUserType.EXTERNAL ? await manager.findOne(AuthorizedUserAccount, { where: { userId: p.user.id } }) : null;
    // An external user created in User Management (no authorized account) has nothing to activate.
    const activated = p.type === AuthorizedUserType.INTERNAL || (account ? !!account.activatedAt : true);
    const values = {
      organizationId: a.organizationId, authorizationId: a.id, projectId: a.projectId, userType: p.type, userId: p.user.id,
      email: p.user.email, status: AuthorizedUserStatus.ACTIVE,
      invitationStatus: p.type === AuthorizedUserType.INTERNAL ? InvitationStatus.NOT_REQUIRED : activated ? InvitationStatus.ACTIVATED : InvitationStatus.PENDING,
      invitationError: null, assignedBy: actor.email, assignedAt: new Date(), activatedAt: activated ? account?.activatedAt ?? null : null,
      validFrom: a.validFrom, validUntil: a.validUntil, deactivatedBy: null, deactivatedAt: null,
    };
    let row: BidOpeningAuthorizedUser;
    if (existingRow) {
      await manager.update(BidOpeningAuthorizedUser, { id: existingRow.id }, values);
      row = { ...existingRow, ...values } as BidOpeningAuthorizedUser;
    } else {
      row = await manager.save(BidOpeningAuthorizedUser, manager.create(BidOpeningAuthorizedUser, values));
    }
    // An existing account not activated yet gets a fresh link with this invitation.
    let token = p.newAccount?.token ?? null;
    let expiry = p.newAccount?.expiry ?? null;
    if (!token && account && !account.activatedAt) {
      const t = newToken();
      expiry = addHours(new Date(), ACTIVATION_TOKEN_HOURS);
      await manager.update(AuthorizedUserAccount, { id: account.id }, { activationTokenHash: t.hash, activationTokenExpiry: expiry, activationSentAt: new Date() });
      token = t.raw;
    }
    return { row, user: p.user, activationToken: token, activationExpiry: expiry };
  }

  /** One email per person, after the change is committed; the outcome is kept on the assignment. */
  private async sendInvites(a: BidOpeningAuthorization, invites: Invite[], actor: AuthorizerActor, activationOnly = false): Promise<void> {
    if (!invites.length) return;
    const project = await this.projectRepo.findOne({ where: { id: a.projectId }, relations: { client: true } });
    const base = (process.env.FRONTEND_URL ?? '').replace(/\/$/, '');
    for (const inv of invites) {
      const name = fullName(inv.user);
      const activationUrl = inv.activationToken ? `${base}/authorized-user/activate?token=${encodeURIComponent(inv.activationToken)}` : null;
      const account = inv.row.userType === AuthorizedUserType.EXTERNAL ? await this.accountRepo.findOne({ where: { userId: inv.user.id } }) : null;
      const mail = activationOnly && activationUrl
        ? {
          subject: authorizedUserActivationSubject({ recipientName: name, companyName: account?.companyName ?? null, projectCode: project?.code ?? null, projectName: project?.projectName ?? null, activationUrl, expiresAt: inv.activationExpiry! }),
          html: authorizedUserActivationTemplate({ recipientName: name, companyName: account?.companyName ?? null, projectCode: project?.code ?? null, projectName: project?.projectName ?? null, activationUrl, expiresAt: inv.activationExpiry! }),
          type: EmailType.AUTHORIZED_USER_ACTIVATION,
        }
        : (() => {
          const d = {
            recipientName: name, isExternal: inv.row.userType === AuthorizedUserType.EXTERNAL,
            projectCode: project?.code ?? '', projectName: project?.projectName ?? '', clientName: project?.client?.clientName ?? null,
            assignedAt: inv.row.assignedAt ?? new Date(), validFrom: a.validFrom, validUntil: a.validUntil,
            minimumParticipants: a.minimumRequiredParticipants, assignedByName: actor.name || actor.email,
            activationUrl, activationExpiresAt: inv.activationExpiry, loginUrl: `${base}/auth/login`,
          };
          return { subject: bidOpeningAuthorizationSubject(d), html: bidOpeningAuthorizationTemplate(d), type: EmailType.BID_OPENING_AUTHORIZATION };
        })();
      let sent = false;
      let error: string | null = null;
      try {
        sent = !!(await this.emailService.sendEmail({
          to: inv.user.email,
          cc: process.env.CC_EMAILS?.split(',').map((s) => s.trim()).filter(Boolean),
          subject: mail.subject,
          html: mail.html,
          emailType: mail.type,
          organizationId: a.organizationId,
          fromUserId: actor.userId,
          createdBy: actor.email,
          reference: { type: 'BID_OPENING_AUTHORIZATION', id: a.id },
          // The raw activation token never reaches the email log.
          redact: inv.activationToken ? [inv.activationToken, encodeURIComponent(inv.activationToken)] : [],
          metadata: { projectId: a.projectId, trackingId: a.trackingId },
        }));
        if (!sent) error = 'The mail server did not accept the email';
      } catch (err) {
        error = err instanceof Error ? err.message : String(err);
        this.logger.error(`Bid opening invitation to ${inv.user.email} failed: ${error}`, err instanceof Error ? err.stack : error);
      }
      const external = inv.row.userType === AuthorizedUserType.EXTERNAL;
      const status = !external ? InvitationStatus.NOT_REQUIRED
        : inv.row.invitationStatus === InvitationStatus.ACTIVATED ? InvitationStatus.ACTIVATED
        : sent ? InvitationStatus.SENT : InvitationStatus.FAILED;
      await this.userAuthRepo.update({ id: inv.row.id }, {
        invitationStatus: status, invitationError: error ? error.slice(0, 1000) : null, invitationSentAt: sent ? new Date() : null,
      });
    }
  }

  private async loadOrThrow(organizationId: string, id: string): Promise<BidOpeningAuthorization> {
    const a = await this.authRepo.findOne({ where: { id, organizationId, isDeleted: false }, relations: { project: { client: true } } });
    if (!a) throw new NotFoundException('Authorization not found');
    return a;
  }

  private async loadUsers(ids: string[]): Promise<Map<string, BidOpeningAuthorizedUser[]>> {
    if (!ids.length) return new Map();
    const rows = await this.userAuthRepo.find({ where: { authorizationId: In(ids) }, relations: { user: { role: true } }, order: { assignedAt: 'ASC' } });
    const out = new Map<string, BidOpeningAuthorizedUser[]>();
    for (const r of rows) out.set(r.authorizationId, [...(out.get(r.authorizationId) ?? []), r]);
    return out;
  }

  /** ACTIVE / INACTIVE, or EXPIRED once validUntil has passed. */
  static effectiveStatus(row: Pick<BidOpeningAuthorizedUser, 'status' | 'validUntil'>, on = today()): AuthorizedUserStatus {
    if (row.status !== AuthorizedUserStatus.ACTIVE) return row.status;
    return row.validUntil && row.validUntil < on ? AuthorizedUserStatus.EXPIRED : AuthorizedUserStatus.ACTIVE;
  }

  private async toResponse(a: BidOpeningAuthorization, rows: BidOpeningAuthorizedUser[]): Promise<AuthorizationResponseDto> {
    const accounts = rows.some((r) => r.userType === AuthorizedUserType.EXTERNAL)
      ? await this.accountRepo.find({ where: { userId: In(rows.filter((r) => r.userType === AuthorizedUserType.EXTERNAL).map((r) => r.userId)) } })
      : [];
    const accountOf = new Map(accounts.map((x) => [x.userId, x]));
    const users: AuthorizedUserResponseDto[] = rows.map((r) => {
      const acc = accountOf.get(r.userId);
      const external = r.userType === AuthorizedUserType.EXTERNAL;
      return {
        id: r.id, userId: r.userId, userType: r.userType,
        name: r.user ? fullName(r.user) : r.email, email: r.user?.email ?? r.email,
        designation: external ? acc?.designation ?? (r.user?.position || null) : r.user?.position || null,
        organizationOrRole: external ? acc?.companyName ?? r.user?.role?.name ?? null : r.user?.role?.name ?? null,
        companyName: external ? acc?.companyName ?? null : null,
        roleName: r.user?.role?.name ?? null,
        status: BidOpeningAuthorizersService.effectiveStatus(r),
        invitationStatus: r.invitationStatus, invitationError: r.invitationError ?? null,
        accountActive: !external || externalReady(r.user, acc),
        assignedBy: r.assignedBy, assignedAt: r.assignedAt, activatedAt: r.activatedAt ?? null,
        validFrom: r.validFrom, validUntil: r.validUntil ?? null, deactivatedBy: r.deactivatedBy ?? null, deactivatedAt: r.deactivatedAt ?? null,
      };
    }).sort((x, y) => Number(x.status !== 'ACTIVE') - Number(y.status !== 'ACTIVE'));
    const active = users.filter((u) => u.status === AuthorizedUserStatus.ACTIVE);
    const eligible = active.filter((u) => u.accountActive).length;
    const required = BidOpeningAuthorizersService.requiredParticipants(a, active.length);
    return {
      id: a.id, projectId: a.projectId, projectCode: a.project?.code ?? '', projectName: a.project?.projectName ?? '',
      clientId: a.project?.clientId ?? null, clientCode: a.project?.client?.code ?? null, clientName: a.project?.client?.clientName ?? null,
      minimumRequiredParticipants: a.minimumRequiredParticipants, requireMinimumParticipants: a.requireMinimumParticipants,
      requireAllAssignedUsers: a.requireAllAssignedUsers, validFrom: a.validFrom, validUntil: a.validUntil ?? null,
      status: a.status, remarks: a.remarks ?? null, users,
      activeUserCount: active.length,
      internalUserCount: active.filter((u) => u.userType === AuthorizedUserType.INTERNAL).length,
      externalUserCount: active.filter((u) => u.userType === AuthorizedUserType.EXTERNAL).length,
      requiredParticipants: required,
      quorumReachable: a.status === AuthorizationStatus.ACTIVE && eligible >= required,
      createdBy: a.createdBy ?? null, createdAt: a.createdAt, updatedBy: a.updatedBy ?? null, updatedAt: a.updatedAt,
    };
  }

  /** Participants an opening needs: the minimum (or 1 when not required), or every active user when all are required. */
  static requiredParticipants(a: Pick<BidOpeningAuthorization, 'minimumRequiredParticipants' | 'requireMinimumParticipants' | 'requireAllAssignedUsers'>, activeUsers: number): number {
    const minimum = a.requireMinimumParticipants ? a.minimumRequiredParticipants : 1;
    return a.requireAllAssignedUsers ? Math.max(minimum, activeUsers) : minimum;
  }

  private async track(
    a: BidOpeningAuthorization, actor: AuthorizerActor, action: WorkflowAction, fromStatus: string | null, toStatus: string | null,
    metadata: Record<string, unknown> | null,
  ): Promise<void> {
    if (!this.workflow) return;
    await this.workflow.track(BidOpeningAuthorization, a, {
      entityType: WorkflowEntityType.BID_OPENING_AUTHORIZATION,
      entityReference: a.project?.code ?? a.projectId,
      action, fromStatus, toStatus, comments: null,
      actor: { userId: actor.userId, name: actor.name, email: actor.email },
      metadata: { projectId: a.projectId, ...(metadata ?? {}) },
    });
  }
}
