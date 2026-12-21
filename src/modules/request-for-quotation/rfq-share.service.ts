import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import { CustomLoggerService } from '../logger/custom-logger.service';
import { WorkflowTrackingService } from '../workflow-tracking/workflow-tracking.service';
import { WorkflowAction, WorkflowEntityType } from '../workflow-tracking/enums/workflow-tracking.enums';
import { User } from '../user/entity/user.entity';
import { MaterialRequisition } from '../material-requisition/entities/material-requisition.entity';
import { MaterialRequisitionParticipant } from '../material-requisition/entities/material-requisition-participant.entity';
import { Rfq } from './entities/rfq.entity';
import { RfqResponseShare, RfqShareRecipient } from './entities/rfq-response-share.entity';
import { RfqStatus, RfqVendorStatus } from './enums/rfq.enums';
import { RfqShareResponseDto } from './dto/rfq-request.dto';
import { RfqResponseDto, RfqShareRecipientOptionDto, RfqShareResultDto, RfqVendorResponseDetailDto } from './dto/rfq-response.dto';
import { RfqAccessService, RfqActor } from './rfq-access.service';
import { RfqNotificationService } from './rfq-notification.service';
import { RfqService } from './rfq.service';

/**
 * "Share Response": the RFQ buyer sends one vendor's response to the users of
 * the RFQ's material requisitions (requester, reviewers, approvers), each by a
 * separate email. Prices — unit and total prices, currency, other charges,
 * totals — are removed here, on the server, unless the buyer ticks "Include
 * Price Information". Every share is recorded (rfq_response_shares).
 */
@Injectable()
export class RfqShareService {
  constructor(
    @InjectRepository(Rfq) private readonly rfqRepo: Repository<Rfq>,
    @InjectRepository(MaterialRequisition) private readonly mrRepo: Repository<MaterialRequisition>,
    @InjectRepository(MaterialRequisitionParticipant) private readonly participantRepo: Repository<MaterialRequisitionParticipant>,
    @InjectRepository(User) private readonly userRepo: Repository<User>,
    @InjectRepository(RfqResponseShare) private readonly shareRepo: Repository<RfqResponseShare>,
    private readonly dataSource: DataSource,
    private readonly access: RfqAccessService,
    private readonly rfqService: RfqService,
    private readonly tracking: WorkflowTrackingService,
    private readonly notifier: RfqNotificationService,
    private readonly logger: CustomLoggerService,
  ) {}

  /** The material requisition users of the RFQ: who raised, reviewed or approved its requisitions. */
  async recipients(organizationId: string, id: string, actor: RfqActor): Promise<RfqShareRecipientOptionDto[]> {
    this.access.assertBuyer(actor);
    const rfq = await this.rfqRepo.findOne({ where: { id, organizationId, isDeleted: false }, relations: { requisitions: true } });
    if (!rfq) throw new NotFoundException('RFQ not found');
    const mrIds = (rfq.requisitions ?? []).map((r) => r.requisitionId);
    if (!mrIds.length) return [];

    const [mrs, participants] = await Promise.all([
      this.mrRepo.find({ where: { id: In(mrIds) }, select: { id: true, mrNumber: true, createdBy: true } }),
      this.participantRepo.find({ where: { requisitionId: In(mrIds) } }),
    ]);
    const mrNumber = new Map(mrs.map((m) => [m.id, m.mrNumber]));
    const roles = new Map<string, Set<string>>(); // by lower-case email
    const add = (email: string | null | undefined, role: string) => {
      if (!email) return;
      const key = email.toLowerCase();
      if (!roles.has(key)) roles.set(key, new Set());
      roles.get(key)!.add(role);
    };
    for (const m of mrs) add(m.createdBy, `Requester · MR ${m.mrNumber}`);
    for (const p of participants) {
      add(p.userEmail, `${p.role === 'APPROVER' ? 'Approver' : 'Reviewer'} · MR ${mrNumber.get(p.requisitionId) ?? ''}`.trim());
    }
    if (!roles.size) return [];

    const users = await this.userRepo.createQueryBuilder('u')
      .where('u.organizationId = :organizationId', { organizationId })
      .andWhere('LOWER(u.email) IN (:...emails)', { emails: [...roles.keys()] })
      .andWhere('u.is_deleted = 0')
      .andWhere('u.is_internal <> 0')
      .getMany();
    return users
      .map((u) => ({
        userId: u.id,
        name: [u.first_name, u.last_name].filter(Boolean).join(' ').trim() || u.email,
        email: u.email,
        roles: [...(roles.get(u.email.toLowerCase()) ?? [])].sort(),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Sends one vendor's response to the chosen users (one email each) and records the share. */
  async share(
    organizationId: string, id: string, rfqVendorId: string, dto: RfqShareResponseDto, actor: RfqActor,
  ): Promise<RfqShareResultDto> {
    this.access.assertBuyer(actor);
    const rfq = await this.rfqService.findOne(organizationId, id, actor);
    if (rfq.status === RfqStatus.DRAFT) throw new ConflictException('A draft RFQ has no responses to share');
    const response = rfq.responses.find((r) => r.id === rfqVendorId);
    if (!response) throw new NotFoundException('This vendor is not on the RFQ');
    if (response.status !== RfqVendorStatus.RESPONDED) {
      throw new ConflictException(`${response.vendorName} has not submitted a response yet`);
    }

    const candidates = await this.recipients(organizationId, id, actor);
    const allowed = new Map(candidates.map((c) => [c.userId, c]));
    const chosen = dto.userIds.map((uid) => allowed.get(uid));
    if (chosen.some((c) => !c)) {
      throw new BadRequestException('Responses can only be shared with the users of this RFQ\'s material requisitions');
    }

    const includePrices = dto.includePrices === true;
    if (includePrices && (rfq.bidsSealed || rfq.sealedVendorIds?.includes(rfqVendorId))) {
      throw new ConflictException(rfq.bidsSealed
        ? 'This is a sealed bid that has not been opened — its prices cannot be shared yet.'
        : "This vendor's bid was not opened — its prices stay sealed on this revision.");
    }
    const shared = includePrices ? response : RfqShareService.withoutPrices(response);
    const message = (dto.message ?? '').trim() || null;
    const sender = { userId: actor.userId, email: actor.email, name: actor.name };

    const results: RfqShareRecipient[] = [];
    for (const c of chosen as RfqShareRecipientOptionDto[]) {
      const result = await this.notifier.responseShared(rfq, shared, includePrices, c, message, organizationId, sender);
      results.push({ userId: c.userId, name: c.name, email: c.email, status: result.sent ? 'SENT' : 'FAILED', error: result.error ?? null });
    }

    const saved = await this.dataSource.transaction(async (manager) => {
      const row = await manager.save(RfqResponseShare, manager.create(RfqResponseShare, {
        organizationId, rfqId: rfq.id, rfqVendorId, includePrices, message, recipients: results,
        sharedBy: actor.email, sharedByName: actor.name,
      }));
      if (rfq.trackingId) {
        await this.tracking.record({
          organizationId,
          trackingId: rfq.trackingId,
          entityType: WorkflowEntityType.RFQ,
          entityId: rfq.id,
          entityReference: rfq.revisionNo ? `${rfq.rfqNumber} Rev ${rfq.revisionNo}` : rfq.rfqNumber,
          action: WorkflowAction.NOTIFIED,
          fromStatus: rfq.status,
          toStatus: rfq.status,
          actor: { userId: actor.userId, name: actor.name, email: actor.email },
          metadata: {
            shareId: row.id, vendorName: response.vendorName, includePrices,
            recipients: results.map((r) => ({ email: r.email, status: r.status })),
          },
        }, manager);
      }
      return row;
    });

    const sent = results.filter((r) => r.status === 'SENT').map((r) => r.email);
    const failed = results.filter((r) => r.status === 'FAILED').map((r) => r.email);
    this.logger.log(
      `RFQ ${rfq.rfqNumber} Rev ${rfq.revisionNo}: ${response.vendorName}'s response shared by ${actor.email} with ${sent.length} user(s)` +
      `${failed.length ? `, ${failed.length} failed` : ''}${includePrices ? ' (with prices)' : ''}`,
      RfqShareService.name,
    );
    return { shareId: saved.id, includePrices, sent, failed };
  }

  /** The response with every price removed (unit and total prices, currency, charges, totals). */
  static withoutPrices(r: RfqVendorResponseDetailDto): RfqVendorResponseDetailDto {
    return {
      ...r,
      quotedCurrency: null,
      quotedTotal: null,
      quotedTotalUsd: null,
      otherCharges: [],
      optionalCharges: [],
      optionalChargesTotal: null,
      commercialTerms: null,
      additionalTerms: [],
      quotes: r.quotes.map((q) => ({ ...q, unitPrice: null, totalPrice: null, exchangeRate: null, totalPriceUsd: null })),
    };
  }
}

export type SharedRfq = RfqResponseDto;
