import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, Repository } from 'typeorm';
import { CustomLoggerService } from '../logger/custom-logger.service';
import { WorkflowTrackingService } from '../workflow-tracking/workflow-tracking.service';
import { WorkflowAction, WorkflowEntityType } from '../workflow-tracking/enums/workflow-tracking.enums';
import { User } from '../user/entity/user.entity';
import { VendorDocument } from '../vendor/entities/vendor-document.entity';
import { Rfq } from './entities/rfq.entity';
import { RfqDocument } from './entities/rfq-document.entity';
import { RfqVendor } from './entities/rfq-vendor.entity';
import { RfqVendorItemQuote } from './entities/rfq-vendor-item-quote.entity';
import { RfqVendorOtherCharge } from './entities/rfq-vendor-other-charge.entity';
import { RfqVendorChecklistItem } from './entities/rfq-vendor-checklist-item.entity';
import { RfqVendorComplianceAnswer } from './entities/rfq-vendor-compliance-answer.entity';
import { RfqVendorDeviation } from './entities/rfq-vendor-deviation.entity';
import {
  PRICE_FREE_TYPES, RfqBidStatus, RfqDeviationCategory, RfqDocumentSection, RfqStatus, RfqVendorStatus,
  VENDOR_COMMERCIAL_TERM_KEYS, VendorCommercialTerms, RFQ_MAX_ADDITIONAL_TERMS, RfqAdditionalTerm,
} from './enums/rfq.enums';
import { RfqAcknowledgementDto, RfqDeviationDto, RfqAdditionalTermDto, RfqDocumentDto, RfqVendorCommercialTermsDto, RfqVendorResponseDto } from './dto/rfq-request.dto';
import {
  RfqAcknowledgementFormDto, RfqResponseDto, RfqVendorDocumentDto, RfqVendorSummaryDto,
} from './dto/rfq-response.dto';
import { RfqAccessService, RfqActor } from './rfq-access.service';
import { RfqNotificationService } from './rfq-notification.service';
import { RfqShareService } from './rfq-share.service';
import { RfqService } from './rfq.service';
import { RfqBidService } from './rfq-bid.service';
import { round, toAcknowledgement } from './rfq-mapper';

const blank = (v: string | null | undefined): string | null => (v ?? '').trim() || null;
const humanize = (v: string) => v.toLowerCase().replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

/**
 * Requests for Quotation — the vendor side. A vendor account answers only its
 * own invitation (rfq_vendors row) on a revision: the RFQ Acknowledgement
 * Form, then its response — prices (or No Bid per line), other charges,
 * qualification documents (every active Vendor Master document is always
 * included), checklist, compliance answers, and technical / commercial
 * deviations. The response can be revised while the revision is open; once a
 * newer revision is issued it is read-only history.
 */
@Injectable()
export class RfqVendorResponseService {
  constructor(
    @InjectRepository(Rfq) private readonly rfqRepo: Repository<Rfq>,
    @InjectRepository(RfqVendor) private readonly rfqVendorRepo: Repository<RfqVendor>,
    @InjectRepository(VendorDocument) private readonly vendorDocRepo: Repository<VendorDocument>,
    @InjectRepository(User) private readonly userRepo: Repository<User>,
    private readonly dataSource: DataSource,
    private readonly access: RfqAccessService,
    private readonly rfqService: RfqService,
    private readonly tracking: WorkflowTrackingService,
    private readonly notifier: RfqNotificationService,
    private readonly logger: CustomLoggerService,
    @Optional() private readonly bids?: RfqBidService,
  ) {}

  // ── Acknowledgement ──────────────────────────────────────────────

  /** The form: the RFQ, the vendor's defaults and any acknowledgement already given. */
  async acknowledgementForm(organizationId: string, id: string, actor: RfqActor): Promise<RfqAcknowledgementFormDto> {
    const { rfq, own } = await this.invitation(organizationId, id, actor, { project: true, client: true, documents: true });
    const me = await this.userRepo.findOne({ where: { id: actor.userId } });
    const name = me ? [me.first_name, me.last_name].filter(Boolean).join(' ').trim() : actor.name;
    return {
      rfqId: rfq.id,
      rfqVendorId: own.id,
      vendorStatus: own.status,
      // Sealed Bid / Type of Bid are internal: never sent to a vendor.
      ndaScope: null,
      pricesRequested: RfqService.pricesRequested(rfq.ndaScope),
      rfqNumber: rfq.rfqNumber,
      revisionNo: rfq.revisionNo,
      subject: rfq.subject ?? null,
      status: rfq.status,
      issueDate: rfq.issueDate ? String(rfq.issueDate).slice(0, 10) : null,
      issuedAt: rfq.issuedAt ?? null,
      bidClosingDate: rfq.bidClosingDate ? String(rfq.bidClosingDate).slice(0, 10) : null,
      sealedBid: null,
      projectCode: rfq.project?.code ?? null,
      projectName: rfq.project?.projectName ?? null,
      clientName: rfq.client?.clientName ?? null,
      buyerName: rfq.contactName ?? null,
      buyerEmail: rfq.contactEmail ?? null,
      buyerPhone: rfq.contactPhone ?? null,
      vendorName: own.vendor?.vendorName ?? null,
      canAcknowledge: rfq.status === RfqStatus.ISSUED && own.status === RfqVendorStatus.ISSUED,
      defaults: {
        vendorName: own.vendor?.vendorName ?? '',
        contactPerson: name || actor.email,
        email: me?.email ?? actor.email,
        phone: me?.mobile || null,
      },
      acknowledgement: toAcknowledgement(own, rfq.documents ?? []),
    };
  }

  /**
   * The vendor submits the Acknowledgement Form (once, while the revision is
   * issued). Participating and quoting → ACKNOWLEDGED (it can now respond);
   * otherwise → DECLINED. The buyer is notified through the workflow step.
   * The acknowledgement document is optional.
   */
  async acknowledge(organizationId: string, id: string, dto: RfqAcknowledgementDto, actor: RfqActor): Promise<RfqAcknowledgementFormDto> {
    const { rfq, own } = await this.invitation(organizationId, id, actor);
    if (rfq.status !== RfqStatus.ISSUED) {
      throw new ConflictException(`This RFQ revision is ${rfq.status.toLowerCase()} and can no longer be acknowledged`);
    }
    if (own.status !== RfqVendorStatus.ISSUED) throw new ConflictException('This RFQ has already been acknowledged');
    if (dto.participate && dto.willSubmitQuotation == null) throw new BadRequestException('Say whether you will submit a quotation');
    const documents = this.resolveVendorDocuments(dto.documents ?? [], RfqDocumentSection.ACKNOWLEDGEMENT);

    const willQuote = dto.participate && dto.willSubmitQuotation === true;
    const toStatus = willQuote ? RfqVendorStatus.ACKNOWLEDGED : RfqVendorStatus.DECLINED;
    await this.dataSource.transaction(async (manager) => {
      await manager.update(RfqVendor, { id: own.id }, {
        status: toStatus,
        participate: dto.participate,
        willSubmitQuotation: willQuote,
        ackVendorName: dto.vendorName.trim(),
        ackContactPerson: dto.contactPerson.trim(),
        ackEmail: dto.email.trim(),
        ackPhone: blank(dto.phone),
        acknowledgedBy: actor.email,
        acknowledgedAt: new Date(),
      });
      await this.writeVendorDocuments(manager, rfq, own, documents, RfqDocumentSection.ACKNOWLEDGEMENT, actor.email);
      await this.record(manager, rfq, own, actor, willQuote ? WorkflowAction.ACKNOWLEDGED : WorkflowAction.DECLINED, own.status, toStatus, {
        participate: dto.participate, willSubmitQuotation: willQuote,
      });
    });
    this.logger.log(`RFQ ${rfq.rfqNumber} Rev ${rfq.revisionNo} ${willQuote ? 'acknowledged' : 'declined'} by ${actor.email}`, RfqVendorResponseService.name);
    return this.acknowledgementForm(organizationId, id, actor);
  }

  // ── Response ─────────────────────────────────────────────────────

  /** Whether a response payload carries any commercial value (unit price, exchange rate, currency, other charges). */
  static carriesPrices(dto: RfqVendorResponseDto): boolean {
    return (dto.items ?? []).some((p) => p.unitPrice != null || p.exchangeRate != null)
      || !!dto.quotedCurrency
      || (dto.otherCharges ?? []).length > 0
      || (dto.optionalCharges ?? []).length > 0;
  }

  /**
   * Saves (and with `submit`, submits) the vendor's response. Partial bidding:
   * each line is BID (needs a unit price) or NOT_TO_BID (no price; left out of
   * the totals). Every active Vendor Master document is always included as a
   * qualification document (an updated version can replace it).
   */
  async saveResponse(organizationId: string, id: string, dto: RfqVendorResponseDto, actor: RfqActor): Promise<RfqResponseDto> {
    const { rfq, own } = await this.invitation(organizationId, id, actor, { items: true, compliances: true }, {
      quotes: true, checklist: true, complianceAnswers: true,
    });
    if (rfq.status !== RfqStatus.ISSUED) {
      throw new ConflictException(rfq.status === RfqStatus.SUPERSEDED
        ? 'A newer revision of this RFQ has been issued — submit your quotation on the latest revision.'
        : `This RFQ revision is ${rfq.status.toLowerCase()} — the quotation can no longer change.`);
    }
    // Acknowledgement is optional: an issued vendor may skip it and quote straight away.
    if (own.status === RfqVendorStatus.DECLINED) throw new ConflictException('You declined this RFQ — a quotation cannot be submitted.');
    // BID-002: after the bid closing date a submitted quotation is final; after the opening nothing changes.
    const lock = RfqService.quotationLock(rfq, own, rfq.sealedBid ? await this.rfqService.bidsOpened(rfq.id) : false);
    if (lock) throw new ConflictException(lock);

    // Technical RFQ: the vendor quotes no prices at all — refused here, whatever the screen sends.
    const priceFree = !!rfq.ndaScope && PRICE_FREE_TYPES.includes(rfq.ndaScope);
    if (priceFree && RfqVendorResponseService.carriesPrices(dto)) {
      throw new BadRequestException('Prices are not requested on this RFQ — leave the price fields empty.');
    }

    // Prices, line by line.
    const items = new Map(rfq.items.map((i) => [i.id, i]));
    const quotes = new Map((own.quotes ?? []).map((q) => [q.rfqItemId, q]));
    for (const p of dto.items ?? []) {
      const item = items.get(p.id);
      if (!item) throw new BadRequestException('A priced line does not belong to this RFQ');
      const q = quotes.get(item.id) ?? this.rfqVendorRepo.manager.create(RfqVendorItemQuote, {
        organizationId, rfqVendorId: own.id, rfqItemId: item.id, bidStatus: null, unitPrice: null, totalPrice: null,
        exchangeRate: null, totalPriceUsd: null, deliveryDuration: null, remarks: null,
      });
      if (p.bidStatus !== undefined) q.bidStatus = p.bidStatus;
      if (p.unitPrice !== undefined) q.unitPrice = p.unitPrice;
      if (p.exchangeRate !== undefined) q.exchangeRate = p.exchangeRate;
      if (p.deliveryDuration !== undefined) q.deliveryDuration = blank(p.deliveryDuration);
      if (p.remarks !== undefined) q.remarks = blank(p.remarks);
      if (q.bidStatus === RfqBidStatus.NOT_TO_BID) {
        // Not bid: no price, nothing in the totals.
        q.unitPrice = null; q.totalPrice = null; q.exchangeRate = null; q.totalPriceUsd = null; q.deliveryDuration = null;
      } else {
        q.totalPrice = q.unitPrice != null ? round(q.unitPrice * item.rfqQuantity, 4) : null;
        q.totalPriceUsd = q.totalPrice != null && q.exchangeRate != null ? round(q.totalPrice * q.exchangeRate, 4) : null;
      }
      quotes.set(item.id, q);
    }

    const checklist = new Map((own.checklist ?? []).map((c) => [c.key, c]));
    for (const a of dto.checklist ?? []) {
      const line = checklist.get(a.key);
      if (!line) throw new BadRequestException(`Unknown checklist item ${a.key}`);
      if (a.provided !== undefined) line.provided = a.provided;
      if (a.reason !== undefined) line.reason = blank(a.reason);
      if (line.provided === false && !line.reason) throw new BadRequestException(`Checklist — ${line.label}: give the reason it is not provided`);
    }

    const requirements = new Map(rfq.compliances.map((c) => [c.id, c]));
    const answers = new Map((own.complianceAnswers ?? []).map((a) => [a.rfqComplianceId, a]));
    for (const a of dto.compliances ?? []) {
      const requirement = requirements.get(a.id);
      if (!requirement) throw new BadRequestException('A compliance answer does not belong to this RFQ');
      const ans = answers.get(a.id) ?? this.rfqVendorRepo.manager.create(RfqVendorComplianceAnswer, {
        organizationId, rfqVendorId: own.id, rfqComplianceId: a.id, vendorResponse: null, compliant: null, remarks: null,
      });
      if (a.vendorResponse !== undefined) ans.vendorResponse = blank(a.vendorResponse);
      if (a.compliant !== undefined) ans.compliant = a.compliant;
      if (a.remarks !== undefined) ans.remarks = blank(a.remarks);
      if (ans.compliant === false && !ans.remarks) {
        throw new BadRequestException(`Compliance item ${requirement.sequence}: say why it is not compliant in the remarks`);
      }
      answers.set(a.id, ans);
    }

    const deviations = dto.deviations !== undefined ? this.resolveDeviations(dto.deviations) : null;
    const qualification = dto.qualificationDocuments !== undefined
      ? this.resolveVendorDocuments(dto.qualificationDocuments, RfqDocumentSection.VENDOR_QUALIFICATION)
      : null;
    const masterDocs = await this.vendorDocRepo.find({ where: { organizationId, vendorId: own.vendorId, isDeleted: false, isActive: true } });
    if (qualification?.some((d) => d.vendorDocumentId)) {
      const owned = new Set(masterDocs.map((d) => d.id));
      if (qualification.some((d) => d.vendorDocumentId && !owned.has(d.vendorDocumentId))) {
        throw new BadRequestException('A qualification document is not one of your Vendor Master documents');
      }
    }

    const currency = dto.quotedCurrency !== undefined ? (dto.quotedCurrency || null) : own.quotedCurrency;
    const quotationReference = dto.quotationReference !== undefined ? (dto.quotationReference?.trim() || null) : own.quotationReference;
    const commercialTerms = dto.commercialTerms !== undefined ? RfqVendorResponseService.commercialTerms(dto.commercialTerms) : undefined;
    const additionalTerms = dto.additionalTerms !== undefined ? RfqVendorResponseService.additionalTerms(dto.additionalTerms) : undefined;
    const technical = dto.technicalDocuments !== undefined
      ? this.resolveVendorDocuments(dto.technicalDocuments, RfqDocumentSection.VENDOR_TECHNICAL)
      : null;
    if (dto.submit) {
      const all = rfq.items.map((i) => quotes.get(i.id));
      const missing: string[] = [];
      const undecided = all.filter((q) => !q?.bidStatus).length;
      if (undecided) missing.push(`Bid or No Bid for ${undecided} line${undecided === 1 ? '' : 's'}`);
      const bids = all.filter((q) => q?.bidStatus === RfqBidStatus.BID);
      if (!bids.length && !undecided) missing.push(priceFree ? 'a Bid on at least one line (or decline the RFQ)' : 'a price for at least one line (or decline the RFQ)');
      if (!priceFree) {
        const unpriced = bids.filter((q) => q!.unitPrice == null).length;
        if (unpriced) missing.push(`the unit price of ${unpriced} line${unpriced === 1 ? '' : 's'} you bid for`);
        if (bids.length && !currency) missing.push('the quoted currency');
      }
      const unchecked = [...checklist.values()].filter((c) => c.provided == null).length;
      if (unchecked) missing.push(`${unchecked} checklist answer${unchecked === 1 ? '' : 's'}`);
      const unanswered = rfq.compliances.filter((c) => answers.get(c.id)?.compliant == null).length;
      if (unanswered) missing.push(`${unanswered} compliance answer${unanswered === 1 ? '' : 's'}`);
      if (missing.length) throw new BadRequestException(`Before submitting your quotation, fill ${missing.join(', ')}.`);
    }

    const fromStatus = own.status;
    const resubmitted = own.status === RfqVendorStatus.RESPONDED;
    await this.dataSource.transaction(async (manager) => {
      if (quotes.size) await manager.save(RfqVendorItemQuote, [...quotes.values()]);
      if (checklist.size) await manager.save(RfqVendorChecklistItem, [...checklist.values()]);
      if (answers.size) await manager.save(RfqVendorComplianceAnswer, [...answers.values()]);
      for (const [list, isOptional] of [[dto.otherCharges, false], [dto.optionalCharges, true]] as const) {
        if (list === undefined) continue;
        await manager.delete(RfqVendorOtherCharge, { rfqVendorId: own.id, isOptional });
        for (const [index, c] of list.entries()) {
          await manager.save(RfqVendorOtherCharge, manager.create(RfqVendorOtherCharge, {
            organizationId, rfqVendorId: own.id, sequence: index + 1, title: c.title.trim(), description: c.description?.trim() || null,
            amount: c.amount, isOptional,
          }));
        }
      }
      if (deviations) {
        await manager.delete(RfqVendorDeviation, { rfqVendorId: own.id });
        for (const d of deviations) {
          await manager.save(RfqVendorDeviation, manager.create(RfqVendorDeviation, { ...d, organizationId, rfqVendorId: own.id }));
        }
      }
      if (qualification) await this.writeVendorDocuments(manager, rfq, own, qualification, RfqDocumentSection.VENDOR_QUALIFICATION, actor.email);
      if (technical) await this.writeVendorDocuments(manager, rfq, own, technical, RfqDocumentSection.VENDOR_TECHNICAL, actor.email);
      await this.includeMasterDocuments(manager, rfq, own, masterDocs, actor.email);

      await manager.update(RfqVendor, { id: own.id }, {
        quotedCurrency: currency,
        quotationReference,
        ...(commercialTerms !== undefined ? { commercialTerms } : {}),
        ...(additionalTerms !== undefined ? { additionalTerms } : {}),
        ...(dto.submit ? {
          status: RfqVendorStatus.RESPONDED, respondedAt: new Date(), respondedBy: actor.email,
          submissionCount: (own.submissionCount ?? 0) + 1,
        } : {}),
      });
      if (dto.submit) {
        // Its bid records (Bids): Technical and Commercial → a Technical and a Commercial record.
        const bids = await this.bids?.recordSubmission(manager, rfq, own);
        await this.record(manager, rfq, own, actor, WorkflowAction.QUOTED, fromStatus, RfqVendorStatus.RESPONDED, {
          resubmitted, bidNumbers: bids?.map((b) => b.bidNumber) ?? [],
        });
      }
    });

    const saved = await this.rfqService.findOne(organizationId, id, actor);
    if (dto.submit) {
      this.logger.log(`RFQ ${saved.rfqNumber} Rev ${saved.revisionNo}: quotation submitted by ${actor.email}`, RfqVendorResponseService.name);
      const response = saved.responses.find((r) => r.id === own.id);
      const buyers = [rfq.createdBy, rfq.issuedBy].filter((e): e is string => !!e);
      if (response) {
        // A sealed bid's prices stay out of the buyer's email too.
        const mailed = rfq.sealedBid ? RfqShareService.withoutPrices(response) : response;
        void this.notifier.responseSubmitted(saved, mailed, organizationId, buyers, { userId: actor.userId, email: actor.email }, resubmitted)
          .catch(() => undefined);
      }
    }
    return saved;
  }

  /** The vendor's Vendor Master documents (included in its response automatically). */
  async vendorDocuments(organizationId: string, id: string, actor: RfqActor): Promise<RfqVendorDocumentDto[]> {
    const { own } = await this.invitation(organizationId, id, actor);
    return this.rfqService.masterDocuments(organizationId, own.vendorId);
  }

  /** The signed-in vendor's RFQs by stage (current revisions). */
  async vendorSummary(organizationId: string, actor: RfqActor): Promise<RfqVendorSummaryDto> {
    const vendorIds = await this.access.vendorIdsOf(organizationId, actor);
    const empty = { awaitingAcknowledgement: 0, acknowledged: 0, responded: 0, acknowledgedTotal: 0, total: 0 };
    if (!vendorIds.length) return empty;
    const rows = await this.rfqVendorRepo.createQueryBuilder('rv')
      .innerJoin('rv.rfq', 'rfq')
      .select('rv.status', 'status')
      .addSelect('rfq.status', 'rfqStatus')
      .addSelect('COUNT(*)', 'n')
      .where('rv.vendorId IN (:...vendorIds)', { vendorIds })
      .andWhere('rfq.organizationId = :organizationId', { organizationId })
      .andWhere('rfq.isDeleted = :no', { no: false })
      .andWhere('rfq.status <> :draft', { draft: RfqStatus.DRAFT })
      .andWhere('rv.status <> :invited', { invited: RfqVendorStatus.INVITED })
      .groupBy('rv.status').addGroupBy('rfq.status')
      .getRawMany<{ status: RfqVendorStatus; rfqStatus: RfqStatus; n: string }>();
    const count = (vs: RfqVendorStatus[], open = false) => rows
      .filter((r) => vs.includes(r.status) && (!open || r.rfqStatus === RfqStatus.ISSUED))
      .reduce((t, r) => t + Number(r.n), 0);
    return {
      awaitingAcknowledgement: count([RfqVendorStatus.ISSUED], true),
      acknowledged: count([RfqVendorStatus.ACKNOWLEDGED], true),
      responded: count([RfqVendorStatus.RESPONDED]),
      acknowledgedTotal: count([RfqVendorStatus.ACKNOWLEDGED, RfqVendorStatus.DECLINED, RfqVendorStatus.RESPONDED]),
      total: rows.reduce((t, r) => t + Number(r.n), 0),
    };
  }

  // ── Helpers ──────────────────────────────────────────────────────

  /** The revision and the signed-in vendor's own invitation on it (or 403 / 404). */
  private async invitation(
    organizationId: string, id: string, actor: RfqActor,
    relations: Record<string, unknown> = {}, ownRelations: Record<string, unknown> = {},
  ): Promise<{ rfq: Rfq; own: RfqVendor }> {
    if (!this.access.isVendorAccount(actor)) throw new ForbiddenException('Only the vendors an RFQ was issued to can do this');
    const rfq = await this.rfqRepo.findOne({
      where: { id, organizationId, isDeleted: false },
      relations: { ...relations, vendors: { vendor: true, ...ownRelations } },
      relationLoadStrategy: 'query',
    });
    if (!rfq) throw new NotFoundException('RFQ not found');
    const own = this.access.ownInvitation(rfq, await this.access.vendorIdsOf(organizationId, actor));
    if (!own) throw new ForbiddenException('This RFQ was not issued to your company');
    if (rfq.status === RfqStatus.DRAFT || own.status === RfqVendorStatus.INVITED) throw new NotFoundException('RFQ not found');
    return { rfq, own };
  }

  private resolveDeviations(rows: RfqDeviationDto[]) {
    const seq: Record<string, number> = {};
    return rows.map((r) => {
      const category = r.category ?? RfqDeviationCategory.TECHNICAL;
      const sr = (seq[category] = (seq[category] ?? 0) + 1);
      const label = `${category === RfqDeviationCategory.COMMERCIAL ? 'Commercial' : 'Technical'} deviation ${sr}`;
      const clauseNo = r.clauseNo?.trim() ?? '';
      const rfqRequirement = r.rfqRequirement?.trim() ?? '';
      const vendorDeviation = r.vendorDeviation === true;
      const justification = blank(r.justification);
      if (!clauseNo) throw new BadRequestException(`${label}: enter the clause no.`);
      if (!rfqRequirement) {
        throw new BadRequestException(`${label}: enter the ${category === RfqDeviationCategory.COMMERCIAL ? 'terms and conditions' : 'RFQ requirement'}`);
      }
      if (!vendorDeviation && !justification) {
        throw new BadRequestException(`${label}: a justification is required when Vendor Deviation is not ticked`);
      }
      return { category, sequence: sr, clauseNo, rfqRequirement, vendorDeviation, justification, sourceDeviationId: null };
    });
  }

  /** The vendor's Commercial Terms, trimmed (blank → null); null when nothing is filled. */
  static commercialTerms(dto: RfqVendorCommercialTermsDto): VendorCommercialTerms | null {
    const out: VendorCommercialTerms = {};
    for (const key of VENDOR_COMMERCIAL_TERM_KEYS) {
      const value = (dto[key] ?? '').trim();
      if (value) out[key] = value;
    }
    return Object.keys(out).length ? out : null;
  }

  /** Additional Terms in order, trimmed; both parts required; at most RFQ_MAX_ADDITIONAL_TERMS. Null when there are none. */
  static additionalTerms(list: RfqAdditionalTermDto[]): RfqAdditionalTerm[] | null {
    if (list.length > RFQ_MAX_ADDITIONAL_TERMS) throw new BadRequestException('You can add a maximum of 100 additional terms.');
    const out = list.map((t, i) => {
      const label = (t.label ?? '').trim();
      const terms = (t.terms ?? '').trim();
      if (!label || !terms) throw new BadRequestException(`Additional term ${i + 1}: enter the term label and the actual terms`);
      return { label, terms };
    });
    return out.length ? out : null;
  }

  /**
   * Vendor Documents need their own title (RFQ-DOC-001); a technical document's short
   * description is optional and its name falls back to the file name.
   */
  private resolveVendorDocuments(docs: RfqDocumentDto[], section: RfqDocumentSection) {
    return docs.map((d, i) => {
      if (d.section !== section) throw new BadRequestException(`Documents of section ${d.section} cannot be saved here`);
      const shortDescription = (d.shortDescription ?? '').trim() || null;
      const documentName = (d.documentName ?? '').trim()
        || (section === RfqDocumentSection.VENDOR_TECHNICAL ? (shortDescription ?? d.fileName ?? 'Technical document').slice(0, 255) : '');
      if (!documentName) throw new BadRequestException(`Enter a title for document ${i + 1}${d.fileName ? ` (${d.fileName})` : ''}`);
      return { ...d, documentName, shortDescription };
    });
  }

  /** Replaces the vendor's own documents of `section` (the buyer's are never touched). */
  private async writeVendorDocuments(
    manager: EntityManager, rfq: Rfq, own: RfqVendor, docs: ReturnType<RfqVendorResponseService['resolveVendorDocuments']>,
    section: RfqDocumentSection, userEmail: string,
  ): Promise<void> {
    // Each document is its own record: a kept one keeps its upload date (only its title can change),
    // a removed one is deleted, a new one is added — nothing already there is replaced.
    const existing = await manager.find(RfqDocument, { where: { rfqId: rfq.id, rfqVendorId: own.id, section } });
    const byUrl = new Map(existing.map((d) => [d.documentUrl, d]));
    const keep = new Set(docs.map((d) => d.documentUrl));
    const gone = existing.filter((d) => !keep.has(d.documentUrl)).map((d) => d.id);
    if (gone.length) await manager.delete(RfqDocument, { id: In(gone) });
    for (const d of docs) {
      const was = byUrl.get(d.documentUrl);
      if (was) {
        const shortDescription = d.shortDescription ?? null;
        if (was.documentName !== d.documentName || (was.shortDescription ?? null) !== shortDescription) {
          await manager.update(RfqDocument, { id: was.id }, { documentName: d.documentName, shortDescription });
        }
        continue;
      }
      byUrl.set(d.documentUrl, d as unknown as RfqDocument);
      await manager.save(RfqDocument, manager.create(RfqDocument, {
        organizationId: rfq.organizationId, rfqId: rfq.id, rfqVendorId: own.id, section,
        documentName: d.documentName, documentUrl: d.documentUrl, fileName: d.fileName ?? null, mimeType: d.mimeType ?? null,
        fileSizeBytes: d.fileSizeBytes ?? null, sourceRequisitionId: null, sourceDocumentId: null, sourceMrNumber: null,
        vendorDocumentId: d.vendorDocumentId ?? null, shortDescription: d.shortDescription ?? null, uploadedBy: userEmail,
      }));
    }
  }

  /** Every active Vendor Master document is part of the response — added when missing. */
  private async includeMasterDocuments(
    manager: EntityManager, rfq: Rfq, own: RfqVendor, masterDocs: VendorDocument[], userEmail: string,
  ): Promise<void> {
    if (!masterDocs.length) return;
    const linked = await manager.find(RfqDocument, {
      where: { rfqId: rfq.id, rfqVendorId: own.id, section: RfqDocumentSection.VENDOR_QUALIFICATION, vendorDocumentId: In(masterDocs.map((d) => d.id)) },
      select: { id: true, vendorDocumentId: true },
    });
    const have = new Set(linked.map((d) => d.vendorDocumentId));
    for (const m of masterDocs.filter((d) => !have.has(d.id))) {
      await manager.save(RfqDocument, manager.create(RfqDocument, {
        organizationId: rfq.organizationId, rfqId: rfq.id, rfqVendorId: own.id, section: RfqDocumentSection.VENDOR_QUALIFICATION,
        documentName: humanize(m.documentType), documentUrl: m.documentUrl, fileName: m.fileName ?? null, mimeType: m.mimeType ?? null,
        fileSizeBytes: m.fileSizeBytes != null ? Number(m.fileSizeBytes) : null, sourceRequisitionId: null, sourceDocumentId: null,
        sourceMrNumber: null, vendorDocumentId: m.id, uploadedBy: userEmail,
      }));
    }
  }

  private async record(
    manager: EntityManager, rfq: Rfq, own: RfqVendor, actor: RfqActor, action: WorkflowAction,
    fromStatus: string | null, toStatus: string | null, metadata: Record<string, unknown>,
  ): Promise<void> {
    if (!rfq.trackingId) {
      rfq.trackingId = this.tracking.generateTrackingId(rfq.organizationId);
      await manager.update(Rfq, { id: rfq.id }, { trackingId: rfq.trackingId });
    }
    await this.tracking.record({
      organizationId: rfq.organizationId,
      trackingId: rfq.trackingId,
      entityType: WorkflowEntityType.RFQ,
      entityId: rfq.id,
      entityReference: rfq.revisionNo ? `${rfq.rfqNumber} Rev ${rfq.revisionNo}` : rfq.rfqNumber,
      action,
      fromStatus,
      toStatus,
      actor: { userId: actor.userId, name: actor.name, email: actor.email },
      metadata: { ...metadata, vendorId: own.vendorId, vendorName: own.vendor?.vendorName ?? null, rfqVendorId: own.id },
    }, manager);
  }
}
