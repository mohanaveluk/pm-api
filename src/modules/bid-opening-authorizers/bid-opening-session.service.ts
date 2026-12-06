import {
  BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, OnModuleInit, Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import { CustomLoggerService } from '../logger/custom-logger.service';
import { NotificationService } from '../notification/notification.service';
import { WorkflowTrackingService } from '../workflow-tracking/workflow-tracking.service';
import { WorkflowAction, WorkflowEntityType } from '../workflow-tracking/enums/workflow-tracking.enums';
import { User } from '../user/entity/user.entity';
import { Rfq } from '../request-for-quotation/entities/rfq.entity';
import { RfqVendor } from '../request-for-quotation/entities/rfq-vendor.entity';
import { RfqStatus, RfqVendorStatus } from '../request-for-quotation/enums/rfq.enums';
import { RfqAccessAuditService, AccessContext } from '../rfq-access-audit/rfq-access-audit.service';
import { RfqAccessEvent } from '../rfq-access-audit/rfq-access-audit.enums';
import { BidOpeningAuthorization } from './entities/bid-opening-authorization.entity';
import { BidOpeningAuthorizedUser } from './entities/bid-opening-authorized-user.entity';
import { AuthorizedUserAccount } from './entities/authorized-user-account.entity';
import { BidOpeningSession } from './entities/bid-opening-session.entity';
import { BidOpeningSessionParticipant } from './entities/bid-opening-session-participant.entity';
import {
  AuthorizationStatus, AuthorizedUserStatus, AuthorizedUserType, BidOpeningSessionStatus, LOCKOUT_MINUTES,
} from './enums/bid-opening.enums';
import { BidOpeningAuthorizersService, externalReady } from './bid-opening-authorizers.service';
import { BidOpeningPasswordService } from './bid-opening-password.service';

export interface SessionActor { userId: string; email: string; name: string; role: string; isInternal?: boolean }

export interface BidOpeningSessionDto {
  id: string;
  rfqId: string;
  projectId: string;
  status: BidOpeningSessionStatus;
  requiredParticipants: number;
  participants: Array<{ userId: string; name: string; email: string; userType: string; authenticatedAt: Date }>;
  quorumMet: boolean;
  startedBy: string;
  startedAt: Date;
  openedBy: string | null;
  openedAt: Date | null;
  /** The vendor submissions (rfq_vendors ids) the session opens; null = every submission (sessions from before the choice). */
  selectedVendorIds: string[] | null;
}

/**
 * Where an RFQ stands on the Bid Opening screen:
 * AWAITING_CLOSING — the bid closing date has not passed yet;
 * PENDING          — closed, no authorization yet;
 * IN_PROGRESS      — some authorizers have authorized, quorum not met;
 * OPENED           — quorum met: the bids are opened (prices of the selected submissions released).
 */
export type BidOpeningStage = 'AWAITING_CLOSING' | 'PENDING' | 'IN_PROGRESS' | 'OPENED';
export const BID_OPENING_STAGES: BidOpeningStage[] = ['AWAITING_CLOSING', 'PENDING', 'IN_PROGRESS', 'OPENED'];

export interface BidOpeningListItemDto {
  rfqId: string;
  rfqNumber: string;
  revisionNo: number;
  subject: string | null;
  projectId: string;
  projectCode: string | null;
  projectName: string | null;
  rfqStatus: RfqStatus;
  bidClosingDate: string | null;
  issuedAt: Date | null;
  vendorCount: number;
  responseCount: number;
  stage: BidOpeningStage;
  authorizedCount: number;
  requiredCount: number;
  authorizedByMe: boolean;
  canAuthorize: boolean;
  openedAt: Date | null;
}

/** One vendor submission on the Bid Opening screen (never a price). */
export interface BidOpeningSubmissionDto {
  rfqVendorId: string;
  vendorName: string;
  vendorCode: string | null;
  respondedAt: Date | null;
  /** In the opening in progress / opened (false: left sealed). Null while no opening has started. */
  selected: boolean | null;
}

export interface BidOpeningDetailDto extends BidOpeningListItemDto {
  /** Who has authorized the current (or released) opening — no secrets. */
  authorizations: Array<{ userId: string; name: string; userType: string; authorizedAt: Date }>;
  /** The project's eligible authorizers and whether each has authorized. */
  authorizers: Array<{ userId: string; name: string; userType: string; authorized: boolean; isMe: boolean }>;
  /** The signed-in user has done Validate User (once) — they authorize with their sign-in password. */
  validated: boolean;
  /** The submitted responses; the first authorizer chooses which to open. */
  submissions: BidOpeningSubmissionDto[];
  /** Chosen by the first authorizer: the others authorize this choice (null while no opening has started). */
  selectedVendorIds: string[] | null;
  /** Why the signed-in user cannot authorize now (null when they can). */
  blockedReason: string | null;
}

export interface BidOpeningListQuery {
  search?: string;
  stage?: BidOpeningStage | 'ALL';
  closingFrom?: string;
  closingTo?: string;
  page?: number;
  limit?: number;
  sortBy?: 'bidClosingDate' | 'rfqNumber' | 'projectName' | 'stage';
  sortOrder?: 'ASC' | 'DESC';
  /** Set by the API from the company user's active project (never taken from the request). */
  projectId?: string;
}

type ProjectGrants = Map<string, { authorization: BidOpeningAuthorization; eligible: BidOpeningAuthorizedUser[]; activeCount: number }>;

/** Statuses in which a sealed-bid revision can be opened (issued; not a draft, cancelled or superseded). */
export const OPENABLE_RFQ_STATUSES = [RfqStatus.ISSUED, RfqStatus.COMPLETED, RfqStatus.APPROVED];
const today = (): string => new Date().toISOString().slice(0, 10);
const sameSet = (a: string[], b: string[]): boolean => a.length === b.length && a.every((x) => b.includes(x));
const fullName = (u: Pick<User, 'first_name' | 'last_name' | 'email'>): string =>
  [u.first_name, u.last_name].filter(Boolean).join(' ').trim() || u.email;
const reference = (rfq: Pick<Rfq, 'rfqNumber' | 'revisionNo'>): string =>
  rfq.revisionNo ? `${rfq.rfqNumber} Rev ${rfq.revisionNo}` : rfq.rfqNumber;
/** The bids may be opened once the bid closing day is over. */
export const biddingClosed = (bidClosingDate: string | null | undefined, on = today()): boolean =>
  !!bidClosingDate && String(bidClosingDate).slice(0, 10) < on;

/**
 * Sealed-bid opening of an RFQ revision. Every check is on the server:
 * - only an issued, sealed-bid revision whose bid closing day is over;
 * - only an eligible authorized bid opener of the RFQ's project (active
 *   authorization and grant, within validity, account active), each with
 *   their OWN Bid Opening Authorization Password (not the sign-in password);
 * - each person counts once (unique per session; the RFQ row is locked while
 *   an authorization is written, so two authorizations never race);
 * - the authorization that completes the quorum releases the prices in the
 *   same transaction — once (no separate "open" step, no double release);
 * - every step is audited (rfq_access_audit_logs) and recorded on the RFQ's
 *   workflow timeline. Until a session is OPENED no API returns the vendors'
 *   prices to anyone but the vendor itself (RfqService masks them).
 */
@Injectable()
export class BidOpeningSessionService implements OnModuleInit {
  constructor(
    @InjectRepository(BidOpeningSession) private readonly sessionRepo: Repository<BidOpeningSession>,
    @InjectRepository(BidOpeningSessionParticipant) private readonly participantRepo: Repository<BidOpeningSessionParticipant>,
    @InjectRepository(BidOpeningAuthorization) private readonly authRepo: Repository<BidOpeningAuthorization>,
    @InjectRepository(BidOpeningAuthorizedUser) private readonly userAuthRepo: Repository<BidOpeningAuthorizedUser>,
    @InjectRepository(AuthorizedUserAccount) private readonly accountRepo: Repository<AuthorizedUserAccount>,
    @InjectRepository(User) private readonly userRepo: Repository<User>,
    @InjectRepository(Rfq) private readonly rfqRepo: Repository<Rfq>,
    @InjectRepository(RfqVendor) private readonly rfqVendorRepo: Repository<RfqVendor>,
    private readonly dataSource: DataSource,
    private readonly logger: CustomLoggerService,
    private readonly passwords: BidOpeningPasswordService,
    @Optional() private readonly workflow?: WorkflowTrackingService,
    @Optional() private readonly notifications?: NotificationService,
    @Optional() private readonly audit?: RfqAccessAuditService,
  ) {}

  /** Bid-opening steps reach the RFQ's buyer and the project's authorizers (the actor is excluded automatically). */
  onModuleInit(): void {
    this.notifications?.registerWorkflowAudience([WorkflowEntityType.BID_OPENING], async (event, manager) => {
      const rfq = await manager.findOne(Rfq, { where: { id: event.entityId }, select: { id: true, createdBy: true, organizationId: true, projectId: true } });
      if (!rfq) return [];
      const ids = new Set<string>();
      if (rfq.createdBy) {
        const buyer = await manager.findOne(User, { where: { email: rfq.createdBy, organizationId: rfq.organizationId }, select: { id: true } });
        if (buyer) ids.add(buyer.id);
      }
      const grants = await manager.find(BidOpeningAuthorizedUser, {
        where: { organizationId: rfq.organizationId, projectId: rfq.projectId, status: AuthorizedUserStatus.ACTIVE }, select: { id: true, userId: true },
      });
      for (const g of grants) ids.add(g.userId);
      return [...ids];
    });
  }

  /** Whether the sealed bids of this RFQ revision have been opened. */
  async isOpened(rfqId: string): Promise<boolean> {
    return (await this.sessionRepo.count({ where: { rfqId, status: BidOpeningSessionStatus.OPENED } })) > 0;
  }

  /** The project's eligible authorized users today (active authorization and user, within validity, account active). */
  async eligibleParticipants(organizationId: string, projectId: string): Promise<{ authorization: BidOpeningAuthorization; users: BidOpeningAuthorizedUser[] }> {
    const authorization = await this.authRepo.findOne({ where: { organizationId, projectId, isDeleted: false } });
    if (!authorization || authorization.status !== AuthorizationStatus.ACTIVE) {
      throw new ConflictException('The project has no active bid opening authorization — set up its Bid Opening Authorizers first');
    }
    const on = today();
    if (authorization.validFrom > on || (authorization.validUntil && authorization.validUntil < on)) {
      throw new ConflictException('The project\'s bid opening authorization is not valid today');
    }
    const rows = await this.userAuthRepo.find({ where: { authorizationId: authorization.id, status: AuthorizedUserStatus.ACTIVE }, relations: { user: true } });
    return { authorization, users: await this.eligibleOf(rows, on) };
  }

  // ── Bid Opening screen ───────────────────────────────────────────

  /** Sealed-bid RFQs of the projects where the signed-in user is an eligible authorizer today. */
  /** The project of an RFQ revision / of an opening session (null when unknown — the caller then 404s as before). */
  async rfqProjectId(organizationId: string, rfqId: string): Promise<string | null> {
    return (await this.rfqRepo.findOne({ select: { id: true, projectId: true }, where: { id: rfqId, organizationId } }))?.projectId ?? null;
  }

  async sessionProjectId(organizationId: string, sessionId: string): Promise<string | null> {
    return (await this.sessionRepo.findOne({ select: { id: true, projectId: true }, where: { id: sessionId, organizationId } }))?.projectId ?? null;
  }

  async list(organizationId: string, actor: SessionActor, query: BidOpeningListQuery): Promise<{ items: BidOpeningListItemDto[]; total: number; page: number; limit: number }> {
    const projects = await this.myProjects(organizationId, actor.userId);
    const page = Math.max(Number(query.page) || 1, 1);
    const limit = Math.min(Math.max(Number(query.limit) || 20, 1), 100);
    if (!projects.size) return { items: [], total: 0, page, limit };

    const qb = this.rfqRepo.createQueryBuilder('rfq')
      .leftJoinAndSelect('rfq.project', 'prj')
      .where('rfq.organizationId = :organizationId', { organizationId })
      .andWhere('rfq.isDeleted = false')
      .andWhere('rfq.sealedBid = true')
      .andWhere('rfq.status IN (:...statuses)', { statuses: OPENABLE_RFQ_STATUSES })
      .andWhere('rfq.projectId IN (:...projectIds)', { projectIds: [...projects.keys()] });
    if (query.projectId) qb.andWhere('rfq.projectId = :activeProjectId', { activeProjectId: query.projectId });
    const search = (query.search ?? '').trim();
    if (search) {
      const like = `%${search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      qb.andWhere('(rfq.rfqNumber LIKE :like OR rfq.subject LIKE :like OR prj.projectName LIKE :like OR prj.code LIKE :like)', { like });
    }
    if (query.closingFrom) qb.andWhere('rfq.bidClosingDate >= :from', { from: query.closingFrom });
    if (query.closingTo) qb.andWhere('rfq.bidClosingDate <= :to', { to: query.closingTo });
    const rfqs = await qb.getMany();

    let items = await this.rows(rfqs, projects, actor.userId);
    if (query.stage && query.stage !== 'ALL') items = items.filter((i) => i.stage === query.stage);
    const dir = query.sortOrder === 'ASC' ? 1 : -1;
    const key = query.sortBy ?? 'bidClosingDate';
    const STAGE_ORDER: Record<BidOpeningStage, number> = { IN_PROGRESS: 0, PENDING: 1, AWAITING_CLOSING: 2, OPENED: 3 };
    const value = (i: BidOpeningListItemDto): string | number =>
      key === 'stage' ? STAGE_ORDER[i.stage] : String((i as unknown as Record<string, unknown>)[key] ?? '');
    items.sort((a, b) => (value(a) < value(b) ? -dir : value(a) > value(b) ? dir : 0));
    return { items: items.slice((page - 1) * limit, page * limit), total: items.length, page, limit };
  }

  /** One RFQ on the Bid Opening screen — the signed-in user must be an authorizer of its project. */
  async detail(organizationId: string, rfqId: string, actor: SessionActor, ctx: AccessContext, audit = true): Promise<BidOpeningDetailDto> {
    const rfq = await this.rfqRepo.findOne({ where: { id: rfqId, organizationId, isDeleted: false }, relations: { project: true } });
    if (!rfq || !rfq.sealedBid || !OPENABLE_RFQ_STATUSES.includes(rfq.status)) throw new NotFoundException('Sealed-bid RFQ not found');
    const projects = await this.myProjects(organizationId, actor.userId);
    const mine = projects.get(rfq.projectId);
    if (!mine) {
      await this.auditFor(rfq, actor, RfqAccessEvent.UNAUTHORIZED_ACCESS, ctx, false, 'Not an authorized bid opener of the project');
      throw new ForbiddenException('You are not an authorized bid opener of this project');
    }
    const [row] = await this.rows([rfq], projects, actor.userId);
    const session = await this.currentSession(rfq.id);
    const participants = session ? await this.participantRepo.find({ where: { sessionId: session.id }, order: { authenticatedAt: 'ASC' } }) : [];
    const authorizedIds = new Set(participants.map((p) => p.userId));
    const validated = await this.passwords.isUserValidated(actor.userId);
    const submitted = await this.submissionsOf(rfq.id);
    const selection = session ? (session.selectedVendorIds ?? submitted.map((v) => v.id)) : null;
    if (audit) await this.auditFor(rfq, actor, RfqAccessEvent.BID_OPENING_VIEWED, ctx, true, null, session);
    return {
      ...row,
      authorizations: participants.map((p) => ({ userId: p.userId, name: p.name, userType: p.userType, authorizedAt: p.authenticatedAt })),
      authorizers: mine.eligible
        .map((g) => ({
          userId: g.userId, name: g.user ? fullName(g.user) : g.email, userType: g.userType,
          authorized: authorizedIds.has(g.userId), isMe: g.userId === actor.userId,
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      validated,
      submissions: submitted.map((v) => ({
        rfqVendorId: v.id, vendorName: v.vendor?.vendorName ?? 'Vendor', vendorCode: v.vendor?.code ?? null,
        respondedAt: v.respondedAt ?? null, selected: selection ? selection.includes(v.id) : null,
      })),
      selectedVendorIds: selection,
      blockedReason: BidOpeningSessionService.blockedReason(row, validated, submitted.length),
    };
  }

  /**
   * The signed-in authorizer authorizes the opening with their sign-in
   * password (after Validate User). The first authorizer chooses the vendor
   * submissions to open; the others authorize that same choice. When this
   * completes the quorum the chosen prices are released at once (same
   * transaction); the other submissions stay sealed on this revision for good.
   */
  async authorize(
    organizationId: string, rfqId: string, password: string, actor: SessionActor, ctx: AccessContext, vendorIds?: string[] | null,
  ): Promise<BidOpeningDetailDto> {
    const rfq = await this.rfqRepo.findOne({ where: { id: rfqId, organizationId, isDeleted: false } });
    if (!rfq) throw new NotFoundException('RFQ not found');
    const refuse = async (reason: string, err: Error, event = RfqAccessEvent.AUTHORIZATION_FAILED): Promise<never> => {
      await this.auditFor(rfq, actor, event, ctx, false, reason);
      throw err;
    };
    if (!rfq.sealedBid) await refuse('Not a sealed bid', new BadRequestException('This RFQ is not a sealed bid — there is nothing to open'));
    if (!OPENABLE_RFQ_STATUSES.includes(rfq.status)) await refuse(`RFQ ${rfq.status}`, new ConflictException(`A ${rfq.status.toLowerCase()} revision cannot be opened`));

    let eligible: { authorization: BidOpeningAuthorization; users: BidOpeningAuthorizedUser[] } | null = null;
    try {
      eligible = await this.eligibleParticipants(organizationId, rfq.projectId);
    } catch (err) {
      await refuse('No active authorization', err as Error, RfqAccessEvent.UNAUTHORIZED_ACCESS);
    }
    const grant = eligible!.users.find((u) => u.userId === actor.userId);
    if (!grant) {
      await refuse('Not an eligible authorizer', new ForbiddenException('You are not an authorized bid opener of this project'), RfqAccessEvent.UNAUTHORIZED_ACCESS);
    }
    if (!biddingClosed(rfq.bidClosingDate)) {
      await refuse('Bid closing date not passed', new ConflictException('The bids can be opened once the bid closing date has passed.'));
    }
    if (await this.isOpened(rfq.id)) await refuse('Already opened', new ConflictException('The bids of this revision have already been opened'));
    const running = await this.currentSession(rfq.id);
    if (running && await this.participantRepo.count({ where: { sessionId: running.id, userId: actor.userId } })) {
      await refuse('Already authorized', new ConflictException('You have already authorized this bid opening'));
    }

    // The vendor submissions: chosen by the first authorizer, the same choice for the others.
    const submittedIds = (await this.submissionsOf(rfq.id)).map((v) => v.id);
    const wanted = vendorIds ? [...new Set(vendorIds)] : null;
    if (wanted && wanted.some((id) => !submittedIds.includes(id))) {
      await refuse('Unknown vendor submission', new BadRequestException('Choose only vendors that submitted a response on this revision.'));
    }
    if (running?.selectedVendorIds && wanted && !sameSet(wanted, running.selectedVendorIds)) {
      await refuse('Different vendor selection', new ConflictException(
        'The opening in progress covers a different choice of vendors — authorize that choice, or ask the buyer to cancel the opening.'));
    }
    if (!running && !wanted?.length) {
      await refuse('No vendor selected', new BadRequestException('Select the vendor submissions to open.'));
    }

    const check = await this.passwords.check(actor.userId, password);
    if (check === 'not-validated') {
      await refuse('User not validated', new ConflictException('Validate your account first (Validate User — a one-time code sent to your email).'));
    }
    if (check === 'locked') {
      await refuse('Password locked', new ForbiddenException(
        `Too many wrong passwords — authorizing bid openings is locked for ${LOCKOUT_MINUTES} minutes.`));
    }
    if (check === 'wrong') await refuse('Wrong password', new BadRequestException('The password is incorrect — enter the password you sign in with.'));

    const { authorization, users } = eligible!;
    const me = await this.userRepo.findOneOrFail({ where: { id: actor.userId } });
    const { session, created, released, distinct } = await this.dataSource.transaction(async (manager) => {
      // One authorization at a time per RFQ: the RFQ row is the lock.
      await manager.findOne(Rfq, { where: { id: rfq.id }, lock: { mode: 'pessimistic_write' } });
      if (await manager.count(BidOpeningSession, { where: { rfqId: rfq.id, status: BidOpeningSessionStatus.OPENED } })) {
        throw new ConflictException('The bids of this revision have already been opened');
      }
      let current = await manager.findOne(BidOpeningSession, { where: { rfqId: rfq.id, status: BidOpeningSessionStatus.IN_PROGRESS } });
      const isNew = !current;
      if (!current) {
        const activeCount = await manager.count(BidOpeningAuthorizedUser, { where: { authorizationId: authorization.id, status: AuthorizedUserStatus.ACTIVE } });
        const required = BidOpeningAuthorizersService.requiredParticipants(authorization, activeCount);
        if (users.length < required) {
          throw new ConflictException(`The project has ${users.length} eligible authorized bid opener(s); an opening needs ${required}.`);
        }
        current = await manager.save(BidOpeningSession, manager.create(BidOpeningSession, {
          organizationId, rfqId: rfq.id, projectId: rfq.projectId, authorizationId: authorization.id,
          status: BidOpeningSessionStatus.IN_PROGRESS, requiredParticipants: required, startedBy: actor.email, startedAt: new Date(),
          trackingId: rfq.trackingId ?? null, selectedVendorIds: wanted,
        }));
      }
      if (await manager.count(BidOpeningSessionParticipant, { where: { sessionId: current.id, userId: actor.userId } })) {
        throw new ConflictException('You have already authorized this bid opening');
      }
      await manager.save(BidOpeningSessionParticipant, manager.create(BidOpeningSessionParticipant, {
        sessionId: current.id, userId: actor.userId, authorizedUserId: grant!.id, email: me.email, name: fullName(me), userType: grant!.userType,
        authenticatedAt: new Date(), ipAddress: ctx.ip?.slice(0, 64) ?? null, userAgent: ctx.userAgent?.slice(0, 255) ?? null,
      }));
      const participants = await manager.find(BidOpeningSessionParticipant, { where: { sessionId: current.id } });
      const allowed = new Set(users.map((u) => u.userId));
      const count = new Set(participants.map((p) => p.userId).filter((id) => allowed.has(id))).size;
      const quorum = count >= current.requiredParticipants;
      if (quorum) {
        current.status = BidOpeningSessionStatus.OPENED;
        current.openedAt = new Date();
        current.openedBy = actor.email;
        await manager.save(BidOpeningSession, current);
      }
      return { session: current, created: isNew, released: quorum, distinct: count };
    });

    await this.auditFor(rfq, actor, RfqAccessEvent.AUTHORIZATION_SUCCEEDED, ctx, true, null, session, {
      authorizedCount: distinct, requiredCount: session.requiredParticipants,
    });
    if (created) {
      await this.record(rfq, actor, WorkflowAction.CREATED, null, BidOpeningSessionStatus.IN_PROGRESS, {
        sessionId: session.id, requiredParticipants: session.requiredParticipants, selectedVendorIds: session.selectedVendorIds,
        comments: `Opening of ${session.selectedVendorIds?.length ?? submittedIds.length} of ${submittedIds.length} vendor submission(s)`,
      });
    }
    await this.record(rfq, actor, WorkflowAction.APPROVED, BidOpeningSessionStatus.IN_PROGRESS,
      released ? BidOpeningSessionStatus.OPENED : BidOpeningSessionStatus.IN_PROGRESS, {
        sessionId: session.id, authorizedCount: distinct, requiredParticipants: session.requiredParticipants,
        comments: `Authorization ${distinct} of ${session.requiredParticipants}`,
      });
    if (released) {
      await this.auditFor(rfq, actor, RfqAccessEvent.PRICES_RELEASED, ctx, true, null, session, {
        authorizedCount: distinct, requiredCount: session.requiredParticipants,
      });
      await this.record(rfq, actor, WorkflowAction.OPENED, BidOpeningSessionStatus.IN_PROGRESS, BidOpeningSessionStatus.OPENED, {
        sessionId: session.id, participants: distinct, requiredParticipants: session.requiredParticipants,
        selectedVendorIds: session.selectedVendorIds,
        comments: `Bids opened — the prices of ${session.selectedVendorIds?.length ?? submittedIds.length} of ${submittedIds.length} vendor submission(s) are released; the rest stay sealed on this revision`,
      });
      this.logger.log(`Sealed bids of RFQ ${reference(rfq)} released after ${distinct} of ${session.requiredParticipants} authorizations`, BidOpeningSessionService.name);
    }
    return this.detail(organizationId, rfq.id, actor, ctx, false);
  }

  /** The buyer cancels an opening in progress: the authorizations so far are dropped and the bids stay sealed. */
  async cancel(organizationId: string, sessionId: string, actor: SessionActor, ctx: AccessContext = {}): Promise<BidOpeningSessionDto> {
    const session = await this.sessionRepo.findOne({ where: { id: sessionId, organizationId } });
    if (!session) throw new NotFoundException('Opening session not found');
    if (session.status !== BidOpeningSessionStatus.IN_PROGRESS) throw new ConflictException('Only a session in progress can be cancelled');
    await this.sessionRepo.update({ id: session.id }, { status: BidOpeningSessionStatus.CANCELLED });
    const rfq = await this.rfqRepo.findOne({ where: { id: session.rfqId } });
    if (rfq) {
      await this.auditFor(rfq, actor, RfqAccessEvent.BID_OPENING_CANCELLED, ctx, true, null, { id: session.id, status: BidOpeningSessionStatus.CANCELLED });
      await this.record(rfq, actor, WorkflowAction.CANCELLED, BidOpeningSessionStatus.IN_PROGRESS, BidOpeningSessionStatus.CANCELLED, { sessionId: session.id });
    }
    return this.toDto(sessionId);
  }

  async forRfq(organizationId: string, rfqId: string): Promise<BidOpeningSessionDto[]> {
    const rows = await this.sessionRepo.find({ where: { organizationId, rfqId }, order: { startedAt: 'DESC' } });
    return Promise.all(rows.map((r) => this.toDto(r.id)));
  }

  static blockedReason(row: Pick<BidOpeningListItemDto, 'stage' | 'authorizedByMe'>, validated: boolean, submissions = 1): string | null {
    if (row.stage === 'OPENED') return 'The bids have been opened.';
    if (row.stage === 'AWAITING_CLOSING') return 'The bids can be opened once the bid closing date has passed.';
    if (row.authorizedByMe) return 'You have already authorized this bid opening.';
    if (!submissions) return 'No vendor has submitted a response on this revision.';
    if (!validated) return 'Validate your account (Validate User) to authorize.';
    return null;
  }

  /** The vendors that submitted a response on the revision (the only ones an opening can release). */
  private async submissionsOf(rfqId: string): Promise<RfqVendor[]> {
    return this.rfqVendorRepo.find({
      where: { rfqId, status: RfqVendorStatus.RESPONDED }, relations: { vendor: true }, order: { sequence: 'ASC' },
    });
  }

  // ── helpers ──────────────────────────────────────────────────────

  private async eligibleOf(rows: BidOpeningAuthorizedUser[], on: string): Promise<BidOpeningAuthorizedUser[]> {
    const externalIds = rows.filter((r) => r.userType === AuthorizedUserType.EXTERNAL).map((r) => r.userId);
    const accounts = externalIds.length ? await this.accountRepo.find({ where: { userId: In(externalIds) } }) : [];
    const accountOf = new Map(accounts.map((a) => [a.userId, a]));
    return rows.filter((r) =>
      BidOpeningAuthorizersService.effectiveStatus(r, on) === AuthorizedUserStatus.ACTIVE
      && r.validFrom <= on
      && r.user && r.user.is_active === 1 && !r.user.is_deleted
      && (r.userType === AuthorizedUserType.INTERNAL || externalReady(r.user, accountOf.get(r.userId))));
  }

  /** Projects where the user is an eligible authorizer today, with each project's authorization and eligible authorizers. */
  private async myProjects(organizationId: string, userId: string): Promise<ProjectGrants> {
    const out: ProjectGrants = new Map();
    const mine = await this.userAuthRepo.find({ where: { organizationId, userId, status: AuthorizedUserStatus.ACTIVE }, select: { id: true, authorizationId: true } });
    if (!mine.length) return out;
    const on = today();
    const authorizations = (await this.authRepo.find({
      where: { id: In(mine.map((m) => m.authorizationId)), organizationId, isDeleted: false, status: AuthorizationStatus.ACTIVE },
    })).filter((a) => a.validFrom <= on && (!a.validUntil || a.validUntil >= on));
    for (const a of authorizations) {
      const rows = await this.userAuthRepo.find({ where: { authorizationId: a.id, status: AuthorizedUserStatus.ACTIVE }, relations: { user: true } });
      const eligible = await this.eligibleOf(rows, on);
      if (eligible.some((g) => g.userId === userId)) out.set(a.projectId, { authorization: a, eligible, activeCount: rows.length });
    }
    return out;
  }

  private async currentSession(rfqId: string): Promise<BidOpeningSession | null> {
    return (await this.sessionRepo.findOne({ where: { rfqId, status: BidOpeningSessionStatus.OPENED } }))
      ?? this.sessionRepo.findOne({ where: { rfqId, status: BidOpeningSessionStatus.IN_PROGRESS } });
  }

  private async rows(rfqs: Rfq[], projects: ProjectGrants, userId: string): Promise<BidOpeningListItemDto[]> {
    if (!rfqs.length) return [];
    const ids = rfqs.map((r) => r.id);
    const sessions = await this.sessionRepo.find({
      where: { rfqId: In(ids), status: In([BidOpeningSessionStatus.IN_PROGRESS, BidOpeningSessionStatus.OPENED]) }, relations: { participants: true },
    });
    const sessionOf = new Map<string, BidOpeningSession>();
    for (const s of sessions) {
      if (!sessionOf.has(s.rfqId) || s.status === BidOpeningSessionStatus.OPENED) sessionOf.set(s.rfqId, s);
    }
    const vendors = await this.rfqVendorRepo.find({ where: { rfqId: In(ids) }, select: { id: true, rfqId: true, status: true } });
    const on = today();
    return rfqs.map((rfq) => {
      const p = projects.get(rfq.projectId)!;
      const s = sessionOf.get(rfq.id);
      const own = vendors.filter((v) => v.rfqId === rfq.id);
      const authorized = new Set((s?.participants ?? []).map((x) => x.userId));
      const stage: BidOpeningStage = s?.status === BidOpeningSessionStatus.OPENED ? 'OPENED'
        : !biddingClosed(rfq.bidClosingDate, on) ? 'AWAITING_CLOSING'
          : s ? 'IN_PROGRESS' : 'PENDING';
      const requiredCount = s ? s.requiredParticipants : BidOpeningAuthorizersService.requiredParticipants(p.authorization, p.activeCount);
      const authorizedByMe = authorized.has(userId);
      return {
        rfqId: rfq.id, rfqNumber: rfq.rfqNumber, revisionNo: rfq.revisionNo, subject: rfq.subject ?? null,
        projectId: rfq.projectId, projectCode: rfq.project?.code ?? null, projectName: rfq.project?.projectName ?? null,
        rfqStatus: rfq.status, bidClosingDate: rfq.bidClosingDate ? String(rfq.bidClosingDate).slice(0, 10) : null, issuedAt: rfq.issuedAt ?? null,
        vendorCount: own.length, responseCount: own.filter((v) => v.status === RfqVendorStatus.RESPONDED).length,
        stage, authorizedCount: authorized.size, requiredCount, authorizedByMe,
        canAuthorize: (stage === 'PENDING' || stage === 'IN_PROGRESS') && !authorizedByMe,
        openedAt: s?.status === BidOpeningSessionStatus.OPENED ? s.openedAt : null,
      };
    });
  }

  private async toDto(id: string): Promise<BidOpeningSessionDto> {
    const s = await this.sessionRepo.findOneOrFail({ where: { id }, relations: { participants: true } });
    const participants = (s.participants ?? []).sort((a, b) => +a.authenticatedAt - +b.authenticatedAt);
    return {
      id: s.id, rfqId: s.rfqId, projectId: s.projectId, status: s.status, requiredParticipants: s.requiredParticipants,
      participants: participants.map((p) => ({ userId: p.userId, name: p.name, email: p.email, userType: p.userType, authenticatedAt: p.authenticatedAt })),
      quorumMet: new Set(participants.map((p) => p.userId)).size >= s.requiredParticipants,
      startedBy: s.startedBy, startedAt: s.startedAt, openedBy: s.openedBy ?? null, openedAt: s.openedAt ?? null,
      selectedVendorIds: s.selectedVendorIds ?? null,
    };
  }

  private async auditFor(
    rfq: Rfq, actor: SessionActor, eventType: RfqAccessEvent, ctx: AccessContext, granted: boolean, denialReason: string | null,
    session?: Pick<BidOpeningSession, 'id' | 'status'> | null, metadata: Record<string, unknown> | null = null,
  ): Promise<void> {
    const opened = session?.status === BidOpeningSessionStatus.OPENED;
    await this.audit?.record({
      organizationId: rfq.organizationId, eventType, rfqId: rfq.id, projectId: rfq.projectId,
      userId: actor.userId, userType: actor.isInternal === false ? 'EXTERNAL' : 'INTERNAL', userEmail: actor.email,
      resourceType: 'BID_OPENING', resourceId: session?.id ?? rfq.id, sealedBid: rfq.sealedBid,
      bidOpeningStatus: session?.status ?? 'SEALED', pricesVisible: opened,
      accessGranted: granted, denialReason, ip: ctx.ip, userAgent: ctx.userAgent, metadata,
    });
  }

  /** Bid-opening steps join the RFQ's workflow timeline (its trackingId); entityId is the RFQ revision. */
  private async record(
    rfq: Rfq, actor: SessionActor, action: WorkflowAction, from: string | null, to: string | null, metadata: Record<string, unknown> | null,
  ): Promise<void> {
    if (!this.workflow || !rfq.trackingId) return;
    const { comments, ...rest } = (metadata ?? {}) as Record<string, unknown> & { comments?: string };
    try {
      await this.workflow.record({
        organizationId: rfq.organizationId,
        trackingId: rfq.trackingId,
        entityType: WorkflowEntityType.BID_OPENING,
        entityId: rfq.id,
        entityReference: reference(rfq),
        action, fromStatus: from, toStatus: to,
        comments: comments ?? null,
        actor: { userId: actor.userId, name: actor.name, email: actor.email },
        metadata: { rfqId: rfq.id, ...rest },
      });
    } catch (err) {
      this.logger.error(`Failed to record bid opening ${action}: ${err instanceof Error ? err.message : String(err)}`, err instanceof Error ? err.stack : String(err));
    }
  }
}
