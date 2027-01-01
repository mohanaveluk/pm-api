import { ConflictException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Brackets, DataSource, EntityManager, In, Not, Repository } from 'typeorm';
import { MasterCodeService } from 'src/common/services/master-code.service';
import { DocumentNumberService, DocumentNumberType } from 'src/common/services/document-number.service';
import { Organization } from '../organization/entity/organization.entity';
import { CustomLoggerService } from '../logger/custom-logger.service';
import { WorkflowAction } from '../workflow-tracking/enums/workflow-tracking.enums';
import { Rfq } from './entities/rfq.entity';
import { RfqVendor } from './entities/rfq-vendor.entity';
import { RfqBid } from './entities/rfq-bid.entity';
import { RfqBidRecordStatus, RfqBidType, RfqStatus, RfqVendorStatus, bidTypesFor, isPricedBid } from './enums/rfq.enums';
import { RfqAccessService } from './rfq-access.service';
import { RfqActor, RfqService } from './rfq.service';
import { RfqPdfService } from './rfq-pdf.service';
import { RfqNotificationService } from './rfq-notification.service';
import { MaterialRequisitionParticipant } from '../material-requisition/entities/material-requisition-participant.entity';
import { RequisitionParticipantRole } from '../material-requisition/enums/material-requisition.enums';
import { User } from '../user/entity/user.entity';
import { BidOpeningAuthorization } from '../bid-opening-authorizers/entities/bid-opening-authorization.entity';
import { BidOpeningAuthorizedUser } from '../bid-opening-authorizers/entities/bid-opening-authorized-user.entity';
import { AuthorizationStatus, AuthorizedUserStatus, AuthorizedUserType } from '../bid-opening-authorizers/enums/bid-opening.enums';
import { BidListItemDto, BidListQueryDto, BidListResponseDto, BidRecordDto, BidRfqDetailDto, BidRevisionDto } from './dto/rfq-bid.dto';

/** Revisions whose bids are history: kept, never sent for evaluation. */
const CLOSED_REVISIONS = [RfqStatus.SUPERSEDED, RfqStatus.CANCELLED];

/** Where the bid opening of a revision stands (sealed commercial bids). */
type OpeningState = 'NONE' | 'IN_PROGRESS' | 'OPENED';

/**
 * Bids: the vendors' bid records on each RFQ revision. A vendor's submission
 * stays in rfq_vendors (and its child tables); each record classifies it by
 * the RFQ's type — Technical and Commercial gives a Technical (unpriced) and a
 * Commercial (priced) record — and tracks the buyer's side: the Bid Submission
 * Number and Send for Evaluation. A sealed Commercial bid goes through the
 * existing Bid Opening (3 of 3) first; its prices stay hidden until then.
 */
@Injectable()
export class RfqBidService {
  constructor(
    @InjectRepository(RfqBid) private readonly bidRepo: Repository<RfqBid>,
    @InjectRepository(Rfq) private readonly rfqRepo: Repository<Rfq>,
    private readonly dataSource: DataSource,
    private readonly masterCodeService: MasterCodeService,
    private readonly access: RfqAccessService,
    private readonly rfqService: RfqService,
    private readonly pdfService: RfqPdfService,
    @Optional() private readonly logger?: CustomLoggerService,
    @Optional() private readonly notifier?: RfqNotificationService,
  ) {}

  private get numbers(): DocumentNumberService { return new DocumentNumberService(this.masterCodeService); }

  // ── Creating the records ─────────────────────────────────────────

  /**
   * The vendor submitted (or updated) its quotation: inside the submit
   * transaction, its bid records are created (one per bid type, with a new Bid
   * Submission Number) or, on an update, stamped again and sent back to
   * Submitted — the buyer re-sends an updated bid for evaluation.
   */
  async recordSubmission(manager: EntityManager, rfq: Rfq, own: RfqVendor, submittedAt = new Date()): Promise<RfqBid[]> {
    const existing = await manager.find(RfqBid, { where: { rfqVendorId: own.id } });
    if (existing.length) {
      for (const b of existing) {
        await manager.update(RfqBid, { id: b.id }, {
          submittedAt, submissionCount: (b.submissionCount ?? 1) + 1, status: RfqBidRecordStatus.SUBMITTED,
          sentForEvaluationAt: null, sentForEvaluationBy: null,
        });
      }
      return existing;
    }
    const types = bidTypesFor(rfq.ndaScope);
    const base = await this.nextNumber(manager, rfq);
    const rows: RfqBid[] = [];
    for (const bidType of types) {
      rows.push(await manager.save(RfqBid, manager.create(RfqBid, {
        organizationId: rfq.organizationId, rfqId: rfq.id, rfqVendorId: own.id, vendorId: own.vendorId,
        bidType, priced: isPricedBid(bidType), bidNumber: RfqBidService.numberFor(base, bidType, types.length),
        status: RfqBidRecordStatus.SUBMITTED, submittedAt, submissionCount: 1,
      })));
    }
    return rows;
  }

  /** A Technical and Commercial pair shares its number: BID02-0000001-T and BID02-0000001-C. */
  static numberFor(base: string, type: RfqBidType, count: number): string {
    if (count < 2) return base;
    return `${base}-${type === RfqBidType.TECHNICAL ? 'T' : 'C'}`;
  }

  private async nextNumber(manager: EntityManager, rfq: Rfq): Promise<string> {
    const taken = async (c: string) =>
      (await manager.count(RfqBid, { where: { organizationId: rfq.organizationId, bidNumber: In([c, `${c}-T`, `${c}-C`]) } })) > 0;
    if (rfq.projectId && manager.queryRunner) {
      return this.numbers.next(manager.queryRunner, rfq.organizationId, rfq.projectId, DocumentNumberType.BID, taken);
    }
    // No project (very old RFQs): a number from the RFQ itself.
    return `BID-${rfq.rfqNumber}-R${rfq.revisionNo}-${Date.now().toString(36).toUpperCase()}`.slice(0, 26);
  }

  /** Quotations submitted before Bids existed get their records the first time Bids is opened. */
  async backfill(organizationId: string): Promise<number> {
    const missing: Array<{ id: string }> = await this.dataSource.query(
      'SELECT rv.id FROM rfq_vendors rv JOIN rfqs r ON r.id = rv.rfqId LEFT JOIN rfq_bids b ON b.rfqVendorId = rv.id '
      + "WHERE rv.organizationId = ? AND rv.status = 'RESPONDED' AND r.is_deleted = 0 AND b.id IS NULL LIMIT 500",
      [organizationId],
    );
    for (const m of missing) {
      await this.dataSource.transaction(async (manager) => {
        const own = await manager.findOne(RfqVendor, { where: { id: m.id } });
        const rfq = own ? await manager.findOne(Rfq, { where: { id: own.rfqId } }) : null;
        if (own && rfq) await this.recordSubmission(manager, rfq, own, own.respondedAt ?? new Date());
      }).catch((err) => this.logger?.error(`Bids: could not create the bid records of submission ${m.id}: ${err instanceof Error ? err.message : String(err)}`,
        err instanceof Error ? err.stack : String(err)));
    }
    return missing.length;
  }

  // ── Lists ────────────────────────────────────────────────────────

  /** RFQ-level list: each RFQ with bids, shown by its latest issued revision. */
  async list(organizationId: string, query: BidListQueryDto, actor: RfqActor): Promise<BidListResponseDto> {
    this.assertInternal(actor);
    await this.backfill(organizationId);
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const qb = this.bidRepo.createQueryBuilder('b')
      .innerJoin('b.rfq', 'r')
      .leftJoin('r.project', 'p')
      .innerJoin('b.rfqVendor', 'rv')
      .leftJoin('rv.vendor', 'v')
      .where('b.organizationId = :organizationId', { organizationId })
      .andWhere('r.isDeleted = :no', { no: false });
    if (query.projectId) qb.andWhere('r.projectId = :projectId', { projectId: query.projectId });
    if (query.bidType) qb.andWhere('b.bidType = :bidType', { bidType: query.bidType });
    const term = query.search?.trim();
    if (term) {
      const like = `%${term.toLowerCase().replace(/[\\%_]/g, '\\$&')}%`;
      qb.andWhere(new Brackets((w) => w
        .where('LOWER(r.rfqNumber) LIKE :like', { like })
        .orWhere('LOWER(r.subject) LIKE :like')
        .orWhere('LOWER(p.projectName) LIKE :like')
        .orWhere('LOWER(p.code) LIKE :like')
        .orWhere('LOWER(v.vendorName) LIKE :like')
        .orWhere('LOWER(b.bidNumber) LIKE :like')));
    }
    const totalRow = await qb.clone().select('COUNT(DISTINCT r.masterId)', 'n').getRawOne<{ n: string }>();
    const total = Number(totalRow?.n ?? 0);
    const groups = await qb.clone()
      .select('r.masterId', 'masterId')
      .addSelect('MAX(b.submittedAt)', 'lastSubmittedAt')
      .addSelect('COUNT(b.id)', 'totalBidCount')
      .groupBy('r.masterId')
      .orderBy('lastSubmittedAt', 'DESC')
      .offset((page - 1) * limit)
      .limit(limit)
      .getRawMany<{ masterId: string; lastSubmittedAt: Date; totalBidCount: string }>();
    const masterIds = groups.map((g) => g.masterId).filter(Boolean);
    if (!masterIds.length) return { items: [], total, page, limit, totalPages: Math.ceil(total / limit) };

    const revisions = await this.rfqRepo.find({
      where: { masterId: In(masterIds), isDeleted: false, status: Not(RfqStatus.DRAFT) },
      relations: { project: true, vendors: { vendor: true } },
      relationLoadStrategy: 'query',
    });
    const latestByMaster = new Map<string, Rfq>();
    for (const r of revisions) {
      const cur = latestByMaster.get(r.masterId!);
      if (!cur || r.revisionNo > cur.revisionNo) latestByMaster.set(r.masterId!, r);
    }
    const latestIds = [...latestByMaster.values()].map((r) => r.id);
    const latestBids = latestIds.length ? await this.bidRepo.find({ where: { rfqId: In(latestIds) } }) : [];
    const items: BidListItemDto[] = groups.flatMap((g) => {
      const r = latestByMaster.get(g.masterId);
      if (!r) return [];
      const bids = latestBids.filter((b) => b.rfqId === r.id);
      const sent = (r.vendors ?? []).filter((v) => v.status !== RfqVendorStatus.INVITED);
      return [{
        masterId: g.masterId,
        rfqId: r.id,
        rfqNumber: r.rfqNumber,
        revisionNo: r.revisionNo,
        revisionCount: revisions.filter((x) => x.masterId === g.masterId).length,
        subject: r.subject ?? null,
        projectId: r.projectId ?? null,
        projectCode: r.project?.code ?? null,
        projectName: r.project?.projectName ?? null,
        ndaScope: r.ndaScope ?? null,
        sealedBid: !!r.sealedBid,
        status: r.status,
        bidClosingDate: r.bidClosingDate ? String(r.bidClosingDate).slice(0, 10) : null,
        vendorCount: sent.length,
        vendorNames: sent.map((v) => v.vendor?.vendorName).filter((n): n is string => !!n),
        bidCount: bids.length,
        vendorSubmissionCount: new Set(bids.map((b) => b.rfqVendorId)).size,
        totalBidCount: Number(g.totalBidCount),
        lastSubmittedAt: g.lastSubmittedAt ?? null,
      }];
    });
    return { items, total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  /** One RFQ's revisions (newest first), each with its own bid records — never mixed across revisions. */
  async detail(organizationId: string, rfqId: string, actor: RfqActor): Promise<BidRfqDetailDto> {
    this.assertInternal(actor);
    const anchor = await this.rfqRepo.findOne({ where: { id: rfqId, organizationId, isDeleted: false } });
    if (!anchor) throw new NotFoundException('RFQ not found');
    const revisions = await this.rfqRepo.find({
      where: anchor.masterId
        ? { masterId: anchor.masterId, organizationId, isDeleted: false, status: Not(RfqStatus.DRAFT) }
        : { id: anchor.id, organizationId },
      relations: { project: true, client: true, vendors: { vendor: true } },
      relationLoadStrategy: 'query',
      order: { revisionNo: 'DESC' },
    });
    const ids = revisions.map((r) => r.id);
    const bids = ids.length ? await this.bidRepo.find({ where: { rfqId: In(ids) }, order: { submittedAt: 'ASC' } }) : [];
    const openings = await this.openingStates(ids);
    const buyer = this.access.isBuyer(actor);
    const latest = revisions[0] ?? anchor;
    const out: BidRevisionDto[] = [];
    for (const rev of revisions) {
      const sealed = await this.rfqService.sealedVendorIds(rev);
      const vendors = new Map((rev.vendors ?? []).map((v) => [v.id, v]));
      out.push({
        rfqId: rev.id,
        revisionNo: rev.revisionNo,
        status: rev.status,
        current: rev.isLatestRevision !== false && rev.status !== RfqStatus.SUPERSEDED,
        ndaScope: rev.ndaScope ?? null,
        sealedBid: !!rev.sealedBid,
        issuedAt: rev.issuedAt ?? null,
        bidClosingDate: rev.bidClosingDate ? String(rev.bidClosingDate).slice(0, 10) : null,
        vendorCount: (rev.vendors ?? []).filter((v) => v.status !== RfqVendorStatus.INVITED).length,
        bidOpening: rev.sealedBid ? openings.get(rev.id) ?? 'NONE' : null,
        bids: RfqBidService.sorted(bids.filter((b) => b.rfqId === rev.id).map((b) => RfqBidService.toRecord(b, rev, vendors.get(b.rfqVendorId), {
          sealed: sealed === 'ALL' || sealed.has(b.rfqVendorId), opening: openings.get(rev.id) ?? 'NONE', buyer,
        }))),
      });
    }
    return {
      masterId: latest.masterId ?? latest.id,
      rfqId: latest.id,
      rfqNumber: latest.rfqNumber,
      subject: latest.subject ?? null,
      projectCode: latest.project?.code ?? null,
      projectName: latest.project?.projectName ?? null,
      clientName: latest.client?.clientName ?? null,
      revisions: out,
    };
  }

  /** A revision's bid records by Vendor, then Bid No. (a vendor's Technical -T before its Commercial -C). */
  static sorted(records: BidRecordDto[]): BidRecordDto[] {
    return [...records].sort((a, b) =>
      a.vendorName.localeCompare(b.vendorName, undefined, { sensitivity: 'base' }) || a.bidNumber.localeCompare(b.bidNumber, undefined, { numeric: true }));
  }

  /** A bid record as the buyer sees it: its stage and what can be done next. */
  static toRecord(
    b: RfqBid, rev: Pick<Rfq, 'sealedBid' | 'status'>, vendor: RfqVendor | undefined,
    o: { sealed: boolean; opening: OpeningState; buyer: boolean },
  ): BidRecordDto {
    const commercialLocked = b.bidType === RfqBidType.COMMERCIAL && !!rev.sealedBid && o.sealed;
    const live = !CLOSED_REVISIONS.includes(rev.status);
    const { stage, label } = RfqBidService.stageOf(b, !!rev.sealedBid, commercialLocked, o.opening);
    return {
      id: b.id,
      bidNumber: b.bidNumber,
      bidType: b.bidType,
      priced: b.priced,
      status: b.status,
      stage,
      stageLabel: label,
      submittedAt: b.submittedAt,
      submissionCount: b.submissionCount,
      sentForEvaluationAt: b.sentForEvaluationAt ?? null,
      sentForEvaluationBy: b.sentForEvaluationBy ?? null,
      rfqVendorId: b.rfqVendorId,
      vendorId: b.vendorId,
      vendorName: vendor?.vendor?.vendorName ?? '—',
      vendorCode: vendor?.vendor?.code ?? null,
      pricesLocked: commercialLocked,
      needsBidOpening: commercialLocked && live,
      canSendForEvaluation: o.buyer && live && b.status === RfqBidRecordStatus.SUBMITTED && !commercialLocked,
      canExportPdf: !commercialLocked,
    };
  }

  /** The stage shown for a bid record (Technical / Commercial / Budgetary). */
  static stageOf(b: Pick<RfqBid, 'bidType' | 'status'>, sealedBid: boolean, commercialLocked: boolean, opening: OpeningState): { stage: string; label: string } {
    const sent = b.status === RfqBidRecordStatus.IN_EVALUATION;
    switch (b.bidType) {
      case RfqBidType.TECHNICAL:
        return sent
          ? { stage: 'TECHNICAL_EVALUATION_IN_PROGRESS', label: 'Technical Evaluation In Progress' }
          : { stage: 'TECHNICAL_REVIEW_PENDING', label: 'Technical Review Pending' };
      case RfqBidType.BUDGETARY:
        return sent
          ? { stage: 'BUDGETARY_REVIEW_IN_PROGRESS', label: 'Budgetary Review In Progress' }
          : { stage: 'BUDGETARY_REVIEW_PENDING', label: 'Budgetary Review Pending' };
      default:
        if (commercialLocked) {
          return opening === 'IN_PROGRESS'
            ? { stage: 'BID_OPENING_IN_PROGRESS', label: 'Bid Opening In Progress' }
            : { stage: 'COMMERCIAL_SEALED', label: 'Commercial Sealed — Bid Opening Pending' };
        }
        if (sent) return { stage: 'COMMERCIAL_EVALUATION_IN_PROGRESS', label: 'Commercial Evaluation In Progress' };
        return sealedBid
          ? { stage: 'COMMERCIAL_OPENED', label: 'Commercial Opened' }
          : { stage: 'COMMERCIAL_EVALUATION_PENDING', label: 'Commercial Evaluation Pending' };
    }
  }

  private async openingStates(rfqIds: string[]): Promise<Map<string, OpeningState>> {
    const out = new Map<string, OpeningState>();
    if (!rfqIds.length) return out;
    const rows: Array<{ rfqId: string; status: string }> = await this.dataSource.query(
      `SELECT rfqId, status FROM bid_opening_sessions WHERE rfqId IN (${rfqIds.map(() => '?').join(',')})`, rfqIds);
    for (const r of rows) {
      const state: OpeningState = r.status === 'OPENED' ? 'OPENED' : 'IN_PROGRESS';
      if (out.get(r.rfqId) !== 'OPENED') out.set(r.rfqId, state);
    }
    return out;
  }

  // ── Actions ──────────────────────────────────────────────────────

  /**
   * Send for Evaluation: a Technical or Budgetary bid at once; a Commercial
   * bid when it is not sealed, or once the Bid Opening (3 of 3) released it.
   */
  async sendForEvaluation(organizationId: string, bidId: string, actor: RfqActor): Promise<BidRfqDetailDto> {
    this.access.assertBuyer(actor);
    const bid = await this.bidRepo.findOne({ where: { id: bidId, organizationId } });
    if (!bid) throw new NotFoundException('Bid not found');
    const rfq = await this.rfqRepo.findOne({
      where: { id: bid.rfqId, organizationId, isDeleted: false },
      relations: { vendors: { vendor: true }, project: true, client: true, requisitions: true },
    });
    if (!rfq) throw new NotFoundException('RFQ not found');
    if (CLOSED_REVISIONS.includes(rfq.status)) {
      throw new ConflictException(`Rev ${rfq.revisionNo} is ${rfq.status.toLowerCase()} — its bids are kept for reference and cannot be sent for evaluation.`);
    }
    if (bid.status !== RfqBidRecordStatus.SUBMITTED) throw new ConflictException(`Bid ${bid.bidNumber} has already been sent for evaluation.`);
    if (bid.bidType === RfqBidType.COMMERCIAL && rfq.sealedBid) {
      const sealed = await this.rfqService.sealedVendorIds(rfq);
      if (sealed === 'ALL' || sealed.has(bid.rfqVendorId)) {
        throw new ForbiddenException('This commercial bid is sealed — the Bid Opening (all three authorizers) must release it before it can be evaluated.');
      }
    }
    const now = new Date();
    const vendorName = rfq.vendors?.find((v) => v.id === bid.rfqVendorId)?.vendor?.vendorName ?? 'The vendor';
    const approvers = (await this.approversOf(organizationId, rfq)).filter((u) => u.email.toLowerCase() !== actor.email?.toLowerCase());
    await this.dataSource.transaction(async (manager) => {
      await manager.update(RfqBid, { id: bid.id }, { status: RfqBidRecordStatus.IN_EVALUATION, sentForEvaluationAt: now, sentForEvaluationBy: actor.email });
      await this.rfqService.record(manager, rfq, actor, WorkflowAction.STATUS_CHANGED, RfqBidRecordStatus.SUBMITTED, RfqBidRecordStatus.IN_EVALUATION, {
        bidId: bid.id, bidNumber: bid.bidNumber, bidType: bid.bidType, vendorName, step: 'SENT_FOR_EVALUATION',
        // Emailed below — their email already becomes their notification.
        emailedTo: approvers.map((u) => u.email),
      });
    });
    this.logger?.log(`Bid ${bid.bidNumber} (${bid.bidType}) on RFQ ${rfq.rfqNumber} Rev ${rfq.revisionNo} sent for evaluation by ${actor.email}`, RfqBidService.name);
    await this.emailApprovers(rfq, bid, vendorName, approvers, now, actor);
    return this.detail(organizationId, rfq.id, actor);
  }

  /**
   * Who is emailed when a bid is sent for evaluation — the approvers of the RFQ:
   * - the project's Bid Opening Authorizers (bid_opening_authorizations /
   *   bid_opening_authorized_users): the active authorization valid today and
   *   its active users valid today;
   * - the approvers of the material requisitions the RFQ was raised from.
   * Internal, active users of the organization only: an external authorizer
   * opens bids but has no access to Bids, so it is not emailed a link to it.
   */
  async approversOf(organizationId: string, rfq: Pick<Rfq, 'projectId' | 'requisitions'>): Promise<Array<{ name: string; email: string }>> {
    const [authorizers, mrApprovers] = await Promise.all([
      this.projectAuthorizerIds(organizationId, rfq.projectId),
      this.requisitionApproverIds(rfq),
    ]);
    const ids = [...new Set([...authorizers, ...mrApprovers])];
    if (!ids.length) return [];
    const users = await this.dataSource.getRepository(User).createQueryBuilder('u')
      .where('u.id IN (:...ids)', { ids })
      .andWhere('u.organizationId = :organizationId', { organizationId })
      .andWhere('u.is_deleted = 0')
      .andWhere('u.is_active = 1')
      .andWhere('u.is_internal <> 0')
      .getMany();
    const seen = new Set<string>();
    return users
      .filter((u) => !!u.email && !seen.has(u.email.toLowerCase()) && !!seen.add(u.email.toLowerCase()))
      .map((u) => ({ name: [u.first_name, u.last_name].filter(Boolean).join(' ').trim() || u.email, email: u.email }));
  }

  /** The internal users of the project's active Bid Opening authorization, valid today. */
  private async projectAuthorizerIds(organizationId: string, projectId: string | null | undefined): Promise<string[]> {
    if (!projectId) return [];
    const on = new Date().toISOString().slice(0, 10);
    const authorization = await this.dataSource.getRepository(BidOpeningAuthorization).findOne({
      where: { organizationId, projectId, isDeleted: false, status: AuthorizationStatus.ACTIVE },
    });
    if (!authorization || authorization.validFrom > on || (authorization.validUntil && authorization.validUntil < on)) return [];
    const rows = await this.dataSource.getRepository(BidOpeningAuthorizedUser).find({
      where: { authorizationId: authorization.id, status: AuthorizedUserStatus.ACTIVE, userType: AuthorizedUserType.INTERNAL },
      select: { id: true, userId: true, validFrom: true, validUntil: true },
    });
    return rows.filter((r) => r.validFrom <= on && (!r.validUntil || r.validUntil >= on)).map((r) => r.userId);
  }

  /** The approvers of the material requisitions the RFQ was raised from. */
  private async requisitionApproverIds(rfq: Pick<Rfq, 'requisitions'>): Promise<string[]> {
    const mrIds = (rfq.requisitions ?? []).map((r) => r.requisitionId);
    if (!mrIds.length) return [];
    const participants = await this.dataSource.getRepository(MaterialRequisitionParticipant).find({
      where: { requisitionId: In(mrIds), role: RequisitionParticipantRole.APPROVER }, select: { id: true, userId: true },
    });
    return participants.map((p) => p.userId).filter(Boolean);
  }

  /** One email per approver; a failed email is logged and never undoes the step. */
  private async emailApprovers(
    rfq: Rfq, bid: RfqBid, vendorName: string, approvers: Array<{ name: string; email: string }>, sentAt: Date, actor: RfqActor,
  ): Promise<void> {
    if (!this.notifier) return;
    if (!approvers.length) {
      this.logger?.warn(`Bid ${bid.bidNumber} sent for evaluation: RFQ ${rfq.rfqNumber} has no approver to email (no internal Bid Opening Authorizer of the project, no material requisition approver)`, RfqBidService.name);
      return;
    }
    const label = bid.bidType === RfqBidType.TECHNICAL ? 'Technical' : bid.bidType === RfqBidType.BUDGETARY ? 'Budgetary' : 'Commercial';
    const data = {
      rfqNumber: rfq.rfqNumber, revisionNo: rfq.revisionNo, subject: rfq.subject ?? null,
      projectCode: rfq.project?.code ?? null, projectName: rfq.project?.projectName ?? null, clientName: rfq.client?.clientName ?? null,
      requisitions: (rfq.requisitions ?? []).slice().sort((a, b) => a.sequence - b.sequence).map((r) => r.mrNumber),
      vendorName, bidNumber: bid.bidNumber, bidType: label, priced: bid.priced, submittedAt: bid.submittedAt,
      sentBy: actor.name, sentByEmail: actor.email, sentAt, trackingId: rfq.trackingId ?? null,
    };
    const results = await Promise.all(approvers.map((u) =>
      this.notifier!.bidSentForEvaluation(rfq.id, data, u, rfq.organizationId, { userId: actor.userId, email: actor.email, name: actor.name }, bid.id)
        .catch((err: unknown) => ({ sent: false, error: err instanceof Error ? err.message : String(err) }))));
    const failed = approvers.filter((_, i) => !results[i].sent).map((u) => u.email);
    if (failed.length) this.logger?.warn(`Bid ${bid.bidNumber}: evaluation email not sent to ${failed.join(', ')}`, RfqBidService.name);
  }

  /** The RFQ revision a bid belongs to (project checks). */
  async rfqIdOf(organizationId: string, bidId: string): Promise<string> {
    const bid = await this.bidRepo.findOne({ where: { id: bidId, organizationId }, select: { id: true, rfqId: true } });
    if (!bid) throw new NotFoundException('Bid not found');
    return bid.rfqId;
  }

  /**
   * The bid as a PDF: the RFQ reference and only what this vendor submitted
   * for this bid type. A sealed Commercial bid cannot be exported before the
   * Bid Opening released it.
   */
  async pdf(organizationId: string, bidId: string, actor: RfqActor): Promise<{ fileName: string; buffer: Buffer; rfqId: string; projectId: string | null }> {
    this.assertInternal(actor);
    const bid = await this.bidRepo.findOne({ where: { id: bidId, organizationId } });
    if (!bid) throw new NotFoundException('Bid not found');
    const full = await this.rfqService.findOne(organizationId, bid.rfqId, actor);
    if (bid.bidType === RfqBidType.COMMERCIAL && (full.sealedVendorIds ?? []).includes(bid.rfqVendorId)) {
      throw new ForbiddenException('This commercial bid is sealed — it can be exported once the Bid Opening (all three authorizers) has released it.');
    }
    const vendor = full.vendors.find((v) => v.id === bid.rfqVendorId);
    const response = full.responses.find((r) => r.id === bid.rfqVendorId);
    if (!vendor || !response) throw new NotFoundException('The vendor submission of this bid was not found');
    const org = await this.dataSource.getRepository(Organization).findOne({ where: { id: organizationId }, select: { id: true, organizationName: true } });
    const buffer = await this.pdfService.render({ ...full, vendors: [vendor], responses: [response] }, org?.organizationName ?? null, {
      vendorCopy: true, bid: { type: bid.bidType, bidNumber: bid.bidNumber, submittedAt: bid.submittedAt, priced: bid.priced },
    });
    this.logger?.log(`Bid ${bid.bidNumber} on RFQ ${full.rfqNumber} Rev ${full.revisionNo} exported as PDF by ${actor.email}`, RfqBidService.name);
    return { fileName: this.pdfService.bidFileName(full, vendor.vendorName, bid.bidType), buffer, rfqId: full.id, projectId: full.projectId ?? null };
  }

  /** Bids are the company's: vendors never see this screen (their own quotation is under Submit Quotation). */
  private assertInternal(actor: RfqActor): void {
    if (this.access.isVendorAccount(actor) || !this.access.isReader(actor)) throw new ForbiddenException('You cannot view bids');
  }
}
