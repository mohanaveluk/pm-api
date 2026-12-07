import {
  BadRequestException, ConflictException, Injectable, NotFoundException, OnModuleInit, Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Brackets, DataSource, EntityManager, In, IsNull, Not, QueryRunner, Repository } from 'typeorm';
import { v4 as uuidv4 } from 'uuid';
import { MasterCodeService, MasterSequenceKey } from 'src/common/services/master-code.service';
import { CloudStorageService } from 'src/common/services/cloud-storage.service';
import { CustomLoggerService } from '../logger/custom-logger.service';
import { NotificationService } from '../notification/notification.service';
import { WorkflowTrackingService } from '../workflow-tracking/workflow-tracking.service';
import { WorkflowAction, WorkflowEntityType } from '../workflow-tracking/enums/workflow-tracking.enums';
import { UserProjectAccessService } from '../user-project-mapping/user-project-access.service';
import { User } from '../user/entity/user.entity';
import { Project } from '../project/entities/project.entity';
import { Client } from '../client/entities/client.entity';
import { Vendor } from '../vendor/entities/vendor.entity';
import { VendorDocument } from '../vendor/entities/vendor-document.entity';
import { VendorStatus } from '../vendor/enums/vendor-status.enum';
import { Organization } from '../organization/entity/organization.entity';
import { MaterialRequisition } from '../material-requisition/entities/material-requisition.entity';
import { MaterialRequisitionItem } from '../material-requisition/entities/material-requisition-item.entity';
import { MaterialRequisitionCompliance } from '../material-requisition/entities/material-requisition-compliance.entity';
import { MaterialRequisitionDeviation } from '../material-requisition/entities/material-requisition-deviation.entity';
import { MaterialRequisitionStatus } from '../material-requisition/enums/material-requisition.enums';
import { Material } from '../material/entities/material.entity';
import { MaterialStatus } from '../material/enums/material-status.enum';
import { Rfq } from './entities/rfq.entity';
import { RfqMaster } from './entities/rfq-master.entity';
import { RfqRequisition } from './entities/rfq-requisition.entity';
import { RfqItem } from './entities/rfq-item.entity';
import { RfqDocument } from './entities/rfq-document.entity';
import { RfqCompliance } from './entities/rfq-compliance.entity';
import { RfqVendor } from './entities/rfq-vendor.entity';
import { RfqVendorChecklistItem } from './entities/rfq-vendor-checklist-item.entity';
import { RfqChecklistItem } from './entities/rfq-checklist-item.entity';
import { PDF_LUMP_SUM_PREFIX, RfqMaterialLinkService } from './rfq-material-link.service';
import { RfqVendorDeviation } from './entities/rfq-vendor-deviation.entity';
import {
  BUYER_DOCUMENT_SECTIONS, RFQ_COMPLIANCE_EDITABLE_STATUSES, RFQ_DEFAULT_CHECKLIST, RFQ_DEFAULT_CONTENT,
  RFQ_DEFAULT_INSTRUCTIONS, RFQ_DEFAULT_SUBJECT, RFQ_READER_ROLES, RFQ_RELEASED_STATUSES, RFQ_STATUS_TRANSITIONS,
  AVAILABLE_ITEM_SOURCES, RFQ_NUMBER_DIGITS, PURCHASE_ORDER_SOURCE_MESSAGE, RfqNdaScope as RfqTypeOfBid,
  RFQ_NUMBER_PATTERN, RFQ_RESERVING_STATUSES, RfqDeviationCategory, RfqDocumentSection, RfqEmailStatus, RfqItemSource, RfqStatus, RfqVendorStatus,
  RfqNdaScope, SEALED_BID_TYPES, SEALED_BID_TYPE_MESSAGE,
} from './enums/rfq.enums';
import {
  CreateRfqDto, RfqChecklistTemplateItemDto, RfqComplianceDto, RfqDocumentDto, RfqItemDto, RfqMaterialOptionsQueryDto, RfqQueryDto, RfqRequisitionContentQueryDto,
  RfqRequisitionOptionsQueryDto, RfqVendorOptionsQueryDto, UpdateRfqDto, UpdateRfqStatusDto,
} from './dto/rfq-request.dto';
import {
  RfqDefaultsDto, RfqListItemDto, RfqListResponseDto, RfqMaterialOptionListDto, RfqPermissionsDto, RfqRequisitionContentDto,
  RfqRequisitionOptionDto, RfqResponseDto, RfqRevisionHistoryDto, RfqVendorDocumentDto, RfqVendorEntryDto,
  RfqVendorOptionDto,
} from './dto/rfq-response.dto';
import { RfqNotificationService } from './rfq-notification.service';
import { RfqPdfService } from './rfq-pdf.service';
import { RfqAccessService, RfqActor, RfqViewer } from './rfq-access.service';
import { addressOf, checklistTemplate, round, toListItem, toResponse, toVendorEntry } from './rfq-mapper';
import { AllocationExclusion, LineAllocation, RequisitionAllocationService } from './requisition-allocation.service';

export type { RfqActor } from './rfq-access.service';

const SORT_COLUMNS: Record<string, string> = {
  rfqNumber: 'rfq.rfqNumber',
  issueDate: 'rfq.issueDate',
  bidClosingDate: 'rfq.bidClosingDate',
  status: 'rfq.status',
  createdAt: 'rfq.createdAt',
  updatedAt: 'rfq.updatedAt',
};

/** The buyer's free-text columns, copied as sent (trimmed; blank → null). */
const TEXT_FIELDS = [
  'subject', 'content', 'instructionsToBidders',
  'scopeDescription', 'scopeQuantityNotes', 'deliveryLocation', 'deliverySchedule',
  'materialGradeStandards', 'designConditions', 'dimensionalRequirements', 'applicableCodes',
  'qualityRequirements', 'regulatoryCompliance', 'inspectionTesting', 'documentationRequirements',
  'pricingFormat', 'incoterms', 'paymentTerms', 'taxesDuties', 'warranty', 'liquidatedDamages',
  'performanceGuarantee', 'insuranceRequirements', 'packingMarking', 'commercialDocumentation',
  'additionalQualificationRequirements',
] as const;

/** Columns a new revision copies from the one it is made from. */
const COPIED_COLUMNS = [
  ...TEXT_FIELDS, 'organizationId', 'code', 'rfqNumber', 'projectId', 'clientId', 'contactName', 'contactEmail',
  'contactPhone', 'bidClosingDate', 'sealedBid', 'ndaScope', 'materialSource', 'trackingId', 'masterId',
] as const;

/** Suggestions for the vendor's "other charges" title. */
export const RFQ_OTHER_CHARGE_TYPES = [
  'Testing charges', 'Packing charges', 'Documentation charges', 'FCA charges', 'FOB charges', 'Freight charges',
];

/** Everything findOne loads for a revision (child collections in separate queries — no cartesian joins). */
const FULL_RELATIONS = {
  project: true, client: true, requisitions: true, items: true, documents: true, compliances: true, checklist: true,
  vendors: { vendor: { addresses: true }, quotes: true, otherCharges: true, checklist: true, complianceAnswers: true, deviations: true },
} as const;

const isoDay = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** Today's calendar date where the server runs (not UTC: an evening in the Americas is already tomorrow in UTC). */
const today = (): string => isoDay(new Date());
/**
 * The earliest date it still is anywhere (UTC−12). A bid closing date is checked against this,
 * so a buyer whose day is behind the server's (or UTC's) can still pick their own today.
 */
export const earliestToday = (now = new Date()): string => new Date(now.getTime() - 12 * 3600_000).toISOString().slice(0, 10);
const blank = (v: string | null | undefined): string | null => (v ?? '').trim() || null;

/**
 * Requests for Quotation — the buyer side.
 *
 * An RFQ (rfq_masters) has revisions (rfqs: Rev 0, 1, 2, …). The buyer writes a
 * revision from approved material requisitions and issues it to one or more
 * vendors; each vendor is emailed separately and answers on its own
 * rfq_vendors row (see RfqVendorResponseService). Only the latest revision can
 * change; issuing a newer revision supersedes the older ones (read-only
 * history, with their responses). Every step is recorded on the requisition's
 * workflow timeline (the RFQ carries the first requisition's trackingId).
 */
@Injectable()
export class RfqService implements OnModuleInit {
  constructor(
    @InjectRepository(Rfq) private readonly rfqRepo: Repository<Rfq>,
    @InjectRepository(RfqItem) private readonly itemRepo: Repository<RfqItem>,
    @InjectRepository(RfqVendor) private readonly rfqVendorRepo: Repository<RfqVendor>,
    @InjectRepository(MaterialRequisition) private readonly mrRepo: Repository<MaterialRequisition>,
    @InjectRepository(MaterialRequisitionItem) private readonly mrItemRepo: Repository<MaterialRequisitionItem>,
    @InjectRepository(Project) private readonly projectRepo: Repository<Project>,
    @InjectRepository(Client) private readonly clientRepo: Repository<Client>,
    @InjectRepository(Vendor) private readonly vendorRepo: Repository<Vendor>,
    @InjectRepository(VendorDocument) private readonly vendorDocRepo: Repository<VendorDocument>,
    @InjectRepository(User) private readonly userRepo: Repository<User>,
    @InjectRepository(Material) private readonly materialRepo: Repository<Material>,
    private readonly dataSource: DataSource,
    private readonly allocation: RequisitionAllocationService,
    private readonly masterCodeService: MasterCodeService,
    private readonly cloudStorageService: CloudStorageService,
    private readonly tracking: WorkflowTrackingService,
    private readonly notifier: RfqNotificationService,
    private readonly pdfService: RfqPdfService,
    private readonly access: RfqAccessService,
    private readonly logger: CustomLoggerService,
    @Optional() private readonly notifications?: NotificationService,
    @Optional() private readonly projectAccess?: UserProjectAccessService,
    @Optional() private readonly materialLink?: RfqMaterialLinkService,
  ) {}

  /** RFQ steps concern the buyer who created it (the actor is excluded by the notifier). */
  onModuleInit(): void {
    this.notifications?.registerWorkflowAudience([WorkflowEntityType.RFQ, WorkflowEntityType.RFQ_APPROVAL], async (event, manager) => {
      const rfq = await manager.findOne(Rfq, { where: { id: event.entityId }, select: { id: true, createdBy: true, organizationId: true } });
      if (!rfq?.createdBy) return [];
      const buyer = await manager.findOne(User, { where: { email: rfq.createdBy, organizationId: rfq.organizationId }, select: { id: true } });
      return buyer ? [buyer.id] : [];
    });
  }

  // ── Editor sources ───────────────────────────────────────────────

  /** Defaults for a new RFQ: the letter's subject / content, the instructions, the buyer as contact. */
  async defaults(actor: RfqActor, organizationId?: string, project?: { projectId: string; projectName: string }): Promise<RfqDefaultsDto> {
    const me = await this.userRepo.findOne({ where: { id: actor.userId } });
    return {
      subject: RFQ_DEFAULT_SUBJECT,
      content: RFQ_DEFAULT_CONTENT,
      instructionsToBidders: RFQ_DEFAULT_INSTRUCTIONS,
      contactName: me ? [me.first_name, me.last_name].filter(Boolean).join(' ').trim() || me.email : actor.name,
      contactEmail: me?.email ?? actor.email,
      contactPhone: me?.mobile || null,
      otherChargeTypes: RFQ_OTHER_CHARGE_TYPES,
      nextRfqNumber: organizationId && project ? await this.previewRfqNumber(organizationId, project.projectId) : '',
    };
  }

  /** Approved material requisitions an RFQ can be raised from (projects the user can see). */
  async requisitionOptions(
    organizationId: string, query: RfqRequisitionOptionsQueryDto, actor: RfqActor,
  ): Promise<RfqRequisitionOptionDto[]> {
    this.access.assertBuyer(actor);
    const qb = this.mrRepo.createQueryBuilder('mr')
      .innerJoinAndSelect('mr.project', 'prj')
      .leftJoinAndSelect('prj.client', 'cli')
      .loadRelationCountAndMap('mr.itemCount', 'mr.items')
      .loadRelationCountAndMap('mr.documentCount', 'mr.documents')
      .where('mr.organizationId = :organizationId', { organizationId })
      .andWhere('mr.isDeleted = :no', { no: false })
      .andWhere('mr.status = :approved', { approved: MaterialRequisitionStatus.APPROVED })
      .orderBy('mr.approvedAt', 'DESC')
      .take(500);
    if (query.projectId) qb.andWhere('mr.projectId = :projectId', { projectId: query.projectId });
    const term = query.search?.trim();
    if (term) {
      const like = `%${term.toLowerCase().replace(/[\\%_]/g, '\\$&')}%`;
      qb.andWhere(new Brackets((w) => w
        .where('LOWER(mr.mrNumber) LIKE :like', { like })
        .orWhere('LOWER(mr.shortDescription) LIKE :like')
        .orWhere('LOWER(prj.code) LIKE :like')
        .orWhere('LOWER(prj.projectName) LIKE :like')
        .orWhere('LOWER(cli.clientName) LIKE :like')));
    }
    this.projectAccess?.scope(qb, 'prj', this.projectViewer(actor));
    const rows = await qb.getMany();
    const except = query.excludeRfqId ? await this.exclusionFor(organizationId, query.excludeRfqId) : null;
    const lines = rows.length
      ? await this.mrItemRepo.find({ where: { requisitionId: In(rows.map((r) => r.id)), organizationId }, select: { id: true, requisitionId: true } })
      : [];
    const allocations = await this.allocation.forLines(organizationId, lines.map((l) => l.id), except);
    const totals = new Map<string, { requested: number; inProgress: number; balance: number; open: number }>();
    for (const l of lines) {
      const a = allocations.get(l.id);
      if (!a) continue;
      const t = totals.get(l.requisitionId) ?? { requested: 0, inProgress: 0, balance: 0, open: 0 };
      t.requested += a.requested; t.inProgress += a.inProgress; t.balance += a.balance; if (a.balance > 0) t.open += 1;
      totals.set(l.requisitionId, t);
    }
    return rows.map((mr) => ({
      id: mr.id,
      mrNumber: mr.mrNumber,
      shortDescription: mr.shortDescription ?? null,
      projectId: mr.projectId,
      projectCode: mr.project?.code ?? null,
      projectName: mr.project?.projectName ?? null,
      clientName: mr.project?.client?.clientName ?? null,
      itemCount: (mr as unknown as { itemCount: number }).itemCount ?? 0,
      documentCount: (mr as unknown as { documentCount: number }).documentCount ?? 0,
      approvedAt: mr.approvedAt ?? null,
      requestedQty: round(totals.get(mr.id)?.requested ?? 0, 3),
      inProgressQty: round(totals.get(mr.id)?.inProgress ?? 0, 3),
      balanceQty: round(totals.get(mr.id)?.balance ?? 0, 3),
      openItemCount: totals.get(mr.id)?.open ?? 0,
      fullyAllocated: (totals.get(mr.id)?.open ?? 0) === 0,
    }));
  }

  /**
   * Material Master rows an RFQ line can be picked from (active materials),
   * searched by code, description, group, commodity (category), manufacturer
   * or part number — paged.
   */
  async materialOptions(organizationId: string, query: RfqMaterialOptionsQueryDto, actor: RfqActor): Promise<RfqMaterialOptionListDto> {
    this.access.assertBuyer(actor);
    const page = query.page ?? 1;
    const limit = query.limit ?? 10;
    const qb = this.materialRepo.createQueryBuilder('m')
      .leftJoinAndSelect('m.materialCategory', 'cat')
      .leftJoinAndSelect('m.materialGroup', 'grp')
      .leftJoinAndSelect('m.unitOfMeasurement', 'u')
      .where('m.organizationId = :organizationId', { organizationId })
      .andWhere('m.isDeleted = :no', { no: false })
      .andWhere('m.status = :active', { active: MaterialStatus.ACTIVE });
    const term = query.search?.trim();
    if (term) {
      const like = `%${term.toLowerCase().replace(/[\\%_]/g, '\\$&')}%`;
      qb.andWhere(new Brackets((w) => w
        .where('LOWER(m.code) LIKE :like', { like })
        .orWhere('LOWER(m.shortDescription) LIKE :like')
        .orWhere('LOWER(grp.name) LIKE :like')
        .orWhere('LOWER(cat.name) LIKE :like')
        .orWhere('LOWER(m.manufacturerName) LIKE :like')
        .orWhere('LOWER(m.manufacturerPartNumber) LIKE :like')));
    }
    qb.orderBy('m.code', 'ASC').skip((page - 1) * limit).take(limit);
    const [rows, total] = await qb.getManyAndCount();
    return {
      items: rows.map((m) => ({
        materialId: m.id,
        code: m.code,
        description: m.shortDescription,
        groupName: m.materialGroup?.name ?? null,
        categoryName: m.materialCategory?.name ?? null,
        uom: m.unitOfMeasurement?.symbol || m.unitOfMeasurement?.code || null,
        manufacturerName: m.manufacturerName ?? null,
        manufacturerPartNumber: m.manufacturerPartNumber ?? null,
      })),
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  /**
   * Everything the editor brings in from the chosen requisitions: their lines
   * (with the quantity still open), compliance items, deviations and documents.
   * The RFQ being edited (all its revisions) does not count against the balance.
   */
  async requisitionContent(
    organizationId: string, query: RfqRequisitionContentQueryDto, actor: RfqActor, projectId?: string,
  ): Promise<RfqRequisitionContentDto> {
    this.access.assertBuyer(actor);
    if (!query.ids.length) return { items: [], compliances: [], deviations: [], documents: [] };
    const mrs = await this.mrRepo.find({
      // Only requisitions of the active project, when there is one.
      where: { id: In(query.ids), organizationId, isDeleted: false, ...(projectId ? { projectId } : {}) },
      relations: { items: true, compliances: true, deviations: true, documents: true },
    });
    const order = new Map(query.ids.map((id, i) => [id, i]));
    mrs.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));

    const except = query.excludeRfqId ? await this.exclusionFor(organizationId, query.excludeRfqId) : null;
    const itemIds = mrs.flatMap((mr) => (mr.items ?? []).map((i) => i.id));
    const allocations = await this.allocation.forLines(organizationId, itemIds, except);

    return {
      items: mrs.flatMap((mr) => (mr.items ?? [])
        .slice().sort((a, b) => a.lineNumber - b.lineNumber)
        .map((i) => {
          const mrQuantity = Number(i.requestedQty);
          const a = allocations.get(i.id);
          return {
            requisitionId: mr.id,
            mrNumber: mr.mrNumber,
            requisitionItemId: i.id,
            lineNumber: i.lineNumber,
            materialId: i.materialId,
            itemCode: i.materialCode,
            description: i.materialDescription,
            uom: i.uom ?? null,
            mrQuantity,
            stockOnHand: a?.stockOnHand ?? 0,
            quotedElsewhere: a?.inProgress ?? 0,
            ordered: a?.ordered ?? 0,
            draftQty: a?.draft ?? 0,
            balance: a?.balance ?? mrQuantity,
          };
        })),
      compliances: mrs.flatMap((mr) => (mr.compliances ?? [])
        .slice().sort((a, b) => a.sequence - b.sequence)
        .map((c) => ({ id: c.id, requisitionId: mr.id, mrNumber: mr.mrNumber, sequence: c.sequence, requirement: c.requirement }))),
      deviations: mrs.flatMap((mr) => (mr.deviations ?? [])
        .slice().sort((a, b) => a.sequence - b.sequence)
        .map((d) => ({
          id: d.id, requisitionId: mr.id, mrNumber: mr.mrNumber, clauseNo: d.clauseNo,
          rfqRequirement: d.rfqRequirement, vendorDeviation: !!d.vendorDeviation, justification: d.justification ?? null,
        }))),
      documents: mrs.flatMap((mr) => (mr.documents ?? []).map((d) => ({
        id: d.id, requisitionId: mr.id, mrNumber: mr.mrNumber, shortDescription: mr.shortDescription ?? null,
        documentType: d.documentType, documentName: d.documentName, documentUrl: d.documentUrl,
        fileName: d.fileName ?? null, mimeType: d.mimeType ?? null,
        fileSizeBytes: d.fileSizeBytes != null ? Number(d.fileSizeBytes) : null,
      }))),
    };
  }

  /** Vendors an RFQ can be addressed to: active, not blacklisted, with their primary address. */
  async vendorOptions(organizationId: string, query: RfqVendorOptionsQueryDto, actor: RfqActor): Promise<RfqVendorOptionDto[]> {
    this.access.assertBuyer(actor);
    const qb = this.vendorRepo.createQueryBuilder('v')
      .leftJoinAndSelect('v.addresses', 'a', 'a.isDeleted = :no', { no: false })
      .where('v.organizationId = :organizationId', { organizationId })
      .andWhere('v.isDeleted = :no')
      .andWhere('v.vendorStatus = :active', { active: VendorStatus.ACTIVE })
      .orderBy('v.vendorName', 'ASC')
      .take(2000);
    const term = query.search?.trim();
    if (term) {
      const like = `%${term.toLowerCase().replace(/[\\%_]/g, '\\$&')}%`;
      qb.andWhere('(LOWER(v.code) LIKE :like OR LOWER(v.vendorName) LIKE :like OR LOWER(v.email) LIKE :like)', { like });
    }
    const vendors = await qb.getMany();
    return vendors.map((v) => ({ id: v.id, code: v.code, vendorName: v.vendorName, email: v.email ?? null, address: addressOf(v.addresses) }));
  }

  /** A vendor's Vendor Master documents. */
  async masterDocuments(organizationId: string, vendorId: string): Promise<RfqVendorDocumentDto[]> {
    const docs = await this.vendorDocRepo.find({
      where: { organizationId, vendorId, isDeleted: false, isActive: true },
      order: { documentType: 'ASC' },
    });
    return docs.map((d) => ({
      id: d.id,
      documentType: d.documentType,
      documentUrl: d.documentUrl,
      fileName: d.fileName ?? null,
      mimeType: d.mimeType ?? null,
      fileSizeBytes: d.fileSizeBytes != null ? Number(d.fileSizeBytes) : null,
      expiryDate: d.expiryDate ?? null,
    }));
  }

  async uploadDocument(organizationId: string, file: Express.Multer.File): Promise<{ message: string; url: string }> {
    await this.cloudStorageService.isFileValid(file);
    const url = await this.cloudStorageService.uploadFile(file, `pm/rfq/${organizationId}`);
    return { message: 'Document uploaded successfully', url };
  }

  // ── Reading ──────────────────────────────────────────────────────

  /**
   * Buyers and readers: one row per RFQ — its latest revision.
   * Vendors: every revision issued to them, with their own status.
   */
  async findAll(organizationId: string, query: RfqQueryDto, actor: RfqActor): Promise<RfqListResponseDto> {
    if (this.access.isVendorAccount(actor)) return this.vendorList(organizationId, query, actor);
    const { search, status, projectId, page = 1, limit = 20, sortBy = 'createdAt', sortOrder = 'DESC' } = query;
    const qb = this.rfqRepo.createQueryBuilder('rfq')
      .leftJoinAndSelect('rfq.project', 'prj')
      .leftJoinAndSelect('rfq.client', 'cli')
      .leftJoinAndSelect('rfq.requisitions', 'req')
      .leftJoinAndSelect('rfq.vendors', 'rv')
      .loadRelationCountAndMap('rfq.itemCount', 'rfq.items')
      .where('rfq.organizationId = :organizationId', { organizationId })
      .andWhere('rfq.isDeleted = :no', { no: false })
      .andWhere('rfq.isLatestRevision = :latest', { latest: true });

    if (!RFQ_READER_ROLES.includes(actor.role)) qb.andWhere('rfq.createdBy = :me', { me: actor.email });
    if (status) qb.andWhere('rfq.status = :status', { status });
    if (projectId) qb.andWhere('rfq.projectId = :projectId', { projectId });
    const term = search?.trim();
    if (term) {
      const like = `%${term.toLowerCase().replace(/[\\%_]/g, '\\$&')}%`;
      qb.andWhere(new Brackets((w) => w
        .where('LOWER(rfq.rfqNumber) LIKE :like', { like })
        .orWhere('LOWER(rfq.code) LIKE :like')
        .orWhere('LOWER(rfq.subject) LIKE :like')
        .orWhere('LOWER(prj.code) LIKE :like')
        .orWhere('LOWER(prj.projectName) LIKE :like')
        .orWhere('LOWER(cli.clientName) LIKE :like')
        .orWhere('LOWER(rfq.trackingId) LIKE :like')
        .orWhere(`EXISTS (SELECT 1 FROM rfq_vendors srv JOIN vendors sv ON sv.id = srv.vendorId
          WHERE srv.rfqId = rfq.id AND (LOWER(sv.vendorName) LIKE :like OR LOWER(sv.code) LIKE :like))`)));
    }

    const groups = query.groupBy === 'project' ? await this.groupTotals(qb, 'rfq.projectId') : undefined;
    const order = sortOrder === 'ASC' ? 'ASC' : 'DESC';
    if (groups) {
      qb.orderBy('prj.code', 'ASC').addOrderBy('rfq.projectId', 'ASC').addOrderBy(SORT_COLUMNS[sortBy] ?? SORT_COLUMNS.createdAt, order);
    } else {
      qb.orderBy(SORT_COLUMNS[sortBy] ?? SORT_COLUMNS.createdAt, order);
    }
    qb.addOrderBy('req.sequence', 'ASC');

    const [rows, total] = await qb.skip((page - 1) * limit).take(limit).getManyAndCount();
    const shortDescriptions = await this.mrShortDescriptions(rows.flatMap((r) => (r.requisitions ?? []).map((q) => q.requisitionId)));
    return {
      items: rows.map((r) => toListItem(r, (r as unknown as { itemCount: number }).itemCount ?? 0, shortDescriptions)),
      total, page, limit, totalPages: Math.ceil(total / limit),
      ...(groups ? { groups } : {}),
    };
  }

  /** The vendor's list: every issued revision it was invited to (its own row only). */
  private async vendorList(organizationId: string, query: RfqQueryDto, actor: RfqActor): Promise<RfqListResponseDto> {
    const { search, page = 1, limit = 20 } = query;
    const vendorIds = await this.access.vendorIdsOf(organizationId, actor);
    if (!vendorIds.length) return { items: [], total: 0, page, limit, totalPages: 0 };
    const qb = this.rfqRepo.createQueryBuilder('rfq')
      .innerJoinAndSelect('rfq.vendors', 'rv', 'rv.vendorId IN (:...vendorIds) AND rv.status <> :invited', {
        vendorIds, invited: RfqVendorStatus.INVITED,
      })
      .leftJoinAndSelect('rfq.project', 'prj')
      .leftJoinAndSelect('rfq.client', 'cli')
      .loadRelationCountAndMap('rfq.itemCount', 'rfq.items')
      .where('rfq.organizationId = :organizationId', { organizationId })
      .andWhere('rfq.isDeleted = :no', { no: false })
      .andWhere('rfq.status <> :draft', { draft: RfqStatus.DRAFT });
    if (query.vendorStatus) qb.andWhere('rv.status = :vs', { vs: query.vendorStatus });
    const term = search?.trim();
    if (term) {
      const like = `%${term.toLowerCase().replace(/[\\%_]/g, '\\$&')}%`;
      qb.andWhere('(LOWER(rfq.rfqNumber) LIKE :like OR LOWER(rfq.subject) LIKE :like OR LOWER(prj.projectName) LIKE :like)', { like });
    }
    qb.orderBy('rfq.bidClosingDate', 'ASC').addOrderBy('rfq.rfqNumber', 'ASC').addOrderBy('rfq.revisionNo', 'DESC');
    const [rows, total] = await qb.skip((page - 1) * limit).take(limit).getManyAndCount();
    return {
      items: rows.map((r) => {
        const own = r.vendors?.[0];
        return toListItem(r, (r as unknown as { itemCount: number }).itemCount ?? 0, new Map(), {
          myStatus: own?.status ?? null, myRfqVendorId: own?.id ?? null,
        });
      }),
      total, page, limit, totalPages: Math.ceil(total / limit),
    };
  }

  /** RFQs per project for the same filters (so a group's heading counts every page). */
  private async groupTotals(qb: ReturnType<Repository<Rfq>['createQueryBuilder']>, column: string) {
    const rows = await qb.clone()
      .select(column, 'k')
      .addSelect('COUNT(DISTINCT rfq.id)', 'total')
      .addSelect('COUNT(DISTINCT CASE WHEN rfq.status IN (:...openStatuses) THEN rfq.id END)', 'open')
      .setParameter('openStatuses', [RfqStatus.DRAFT, RfqStatus.ISSUED])
      .groupBy(column)
      .orderBy()
      .getRawMany<{ k: string | null; total: string; open: string }>();
    return rows.map((r) => ({ key: r.k ?? null, total: Number(r.total), open: Number(r.open) }));
  }

  /** Revision History: every revision of the RFQ that `id` belongs to, newest first. */
  async revisionHistory(organizationId: string, id: string, actor: RfqActor): Promise<RfqRevisionHistoryDto> {
    const rfq = await this.loadOrThrow(organizationId, id);
    if (!this.access.isReader(actor) && !(actor.isInternal && rfq.createdBy === actor.email)) {
      this.access.assertBuyer(actor);
    }
    const master = rfq.masterId ? await this.dataSource.getRepository(RfqMaster).findOne({ where: { id: rfq.masterId } }) : null;
    const revisions = await this.rfqRepo.find({
      where: master ? { masterId: master.id, organizationId, isDeleted: false } : { id: rfq.id },
      relations: { project: true, client: true, requisitions: true, vendors: true },
      order: { revisionNo: 'DESC' },
    });
    const counts = await this.itemCounts(revisions.map((r) => r.id));
    const shortDescriptions = await this.mrShortDescriptions(revisions.flatMap((r) => (r.requisitions ?? []).map((q) => q.requisitionId)));
    const latest = revisions.find((r) => r.isLatestRevision) ?? revisions[0];
    return {
      masterId: master?.id ?? rfq.id,
      rfqNumber: master?.rfqNumber ?? rfq.rfqNumber,
      code: master?.code ?? rfq.code,
      latestRevisionId: latest.id,
      latestRevisionNo: latest.revisionNo,
      revisions: revisions.map((r) => toListItem(r, counts.get(r.id) ?? 0, shortDescriptions, { revisionCount: revisions.length })),
      canCreateRevision: this.access.isBuyer(actor) && this.canRevise(latest),
    };
  }

  /** The project an RFQ revision belongs to (404 when it does not exist in the organization). */
  async projectIdOf(organizationId: string, id: string): Promise<string> {
    const rfq = await this.rfqRepo.findOne({ select: { id: true, projectId: true }, where: { id, organizationId, isDeleted: false } });
    if (!rfq) throw new NotFoundException('RFQ not found');
    return rfq.projectId;
  }

  /** One revision for the signed-in user: the package, the vendors and the responses they may see. */
  async findOne(organizationId: string, id: string, actor: RfqActor): Promise<RfqResponseDto> {
    const rfq = await this.rfqRepo.findOne({
      where: { id, organizationId, isDeleted: false },
      relations: FULL_RELATIONS,
      relationLoadStrategy: 'query',
    });
    if (!rfq) throw new NotFoundException('RFQ not found');
    const vendorIds = this.access.isVendorAccount(actor) ? await this.access.vendorIdsOf(organizationId, actor) : [];
    const own = this.access.ownInvitation(rfq, vendorIds);
    const viewer = this.access.viewerOf(rfq, actor, own);
    const visibleVendors = viewer === 'VENDOR' ? [own!] : (rfq.vendors ?? []);

    const internal = viewer !== 'VENDOR';
    const [revisions, history, shortDescriptions] = await Promise.all([
      internal ? this.revisionRefs(rfq) : Promise.resolve([]),
      internal ? this.tracking.eventsFor(organizationId, [WorkflowEntityType.RFQ, WorkflowEntityType.RFQ_APPROVAL], id) : Promise.resolve([]),
      this.mrShortDescriptions((rfq.requisitions ?? []).map((q) => q.requisitionId)),
    ]);
    const latest = revisions[0];
    const response = toResponse(rfq, {
      visibleVendors,
      shortDescriptions,
      revisions,
      latestRevisionId: latest?.id ?? (rfq.isLatestRevision ? rfq.id : null),
      latestRevisionNo: latest?.revisionNo ?? rfq.revisionNo,
      history,
      permissions: this.permissionsFor(rfq, viewer, own, actor),
    });
    // Sealed bid: until the authorized quorum has opened the bids of this
    // revision, the company sees who responded but not one price (screens,
    // PDF, shares). The opening releases only the vendors the authorizers chose;
    // the others stay sealed on this revision. A vendor always sees its own prices.
    if (!internal) return response;
    const sealed = await this.sealedVendorIds(rfq);
    response.bidsSealed = sealed === 'ALL';
    response.sealedVendorIds = sealed === 'ALL' ? response.vendors.map((v) => v.id) : [...sealed];
    return response.sealedVendorIds.length ? RfqService.withoutVendorPrices(response, new Set(response.sealedVendorIds)) : response;
  }

  /**
   * Whose prices the company may not see on this revision: ALL while no opening
   * session has opened a sealed bid; after the opening, the vendors it left out
   * (an opening from before the vendor choice released everyone). Not a sealed
   * bid, or a draft: nobody.
   */
  private async sealedVendorIds(rfq: Rfq): Promise<'ALL' | Set<string>> {
    if (!rfq.sealedBid || rfq.status === RfqStatus.DRAFT) return new Set();
    try {
      const rows: Array<{ selectedVendorIds: unknown }> = await this.dataSource.query(
        "SELECT selectedVendorIds FROM bid_opening_sessions WHERE rfqId = ? AND status = 'OPENED' LIMIT 1", [rfq.id]);
      if (!rows.length) return 'ALL';
      const raw = rows[0].selectedVendorIds;
      const selected = raw == null ? null : (typeof raw === 'string' ? JSON.parse(raw) : raw) as string[];
      if (!selected) return new Set();
      return new Set((rfq.vendors ?? []).map((v) => v.id).filter((id) => !selected.includes(id)));
    } catch {
      return 'ALL';
    }
  }

  /** The prices of the given vendors removed (totals, line prices, other and optional charges); every vendor when no set is given. */
  static withoutVendorPrices(r: RfqResponseDto, only?: Set<string>): RfqResponseDto {
    const hide = (id: string) => !only || only.has(id);
    return {
      ...r,
      vendors: r.vendors.map((v) => (hide(v.id) ? { ...v, quotedTotal: null, quotedTotalUsd: null } : v)),
      responses: r.responses.map((x) => !hide(x.id) ? x : ({
        ...x, quotedCurrency: null, quotedTotal: null, quotedTotalUsd: null, otherCharges: [], optionalCharges: [], optionalChargesTotal: null,
        quotes: x.quotes.map((q) => ({ ...q, unitPrice: null, totalPrice: null, exchangeRate: null, totalPriceUsd: null })),
      })),
    };
  }

  /**
   * The RFQ revision as a PDF — once issued (a draft is not a document yet).
   * The company may ask for one vendor's copy (rfqVendorId): addressed to that
   * vendor, with its response (withResponse, default) or the RFQ alone. Sealed
   * prices stay hidden exactly as on screen. A vendor always gets its own copy.
   */
  async pdf(
    organizationId: string, id: string, actor: RfqActor, options: { rfqVendorId?: string | null; withResponse?: boolean } = {},
  ): Promise<{ fileName: string; buffer: Buffer; rfq: RfqResponseDto }> {
    const full = await this.findOne(organizationId, id, actor);
    if (full.status === RfqStatus.DRAFT) throw new ConflictException('A draft RFQ cannot be downloaded — issue it first.');
    const forVendor = full.permissions?.viewer !== 'VENDOR' && options.rfqVendorId ? options.rfqVendorId : null;
    let rfq = full;
    let vendorName: string | null = null;
    if (forVendor) {
      const vendor = full.vendors.find((v) => v.id === forVendor);
      if (!vendor) throw new NotFoundException('This vendor is not on the RFQ');
      vendorName = vendor.vendorName;
      rfq = {
        ...full,
        vendors: [vendor],
        responses: options.withResponse === false ? [] : full.responses.filter((r) => r.id === forVendor),
      };
    }
    const org = await this.dataSource.getRepository(Organization).findOne({
      where: { id: organizationId }, select: { id: true, organizationName: true },
    });
    const buffer = await this.pdfService.render(rfq, org?.organizationName ?? null, { vendorCopy: !!forVendor });
    this.logger.log(`RFQ ${rfq.rfqNumber} Rev ${rfq.revisionNo} downloaded as PDF by ${actor.email}${vendorName ? ` (copy for ${vendorName})` : ''}`, RfqService.name);
    return { fileName: this.pdfService.fileName(rfq, vendorName), buffer, rfq };
  }

  // ── Buyer: create / update ───────────────────────────────────────

  async create(organizationId: string, dto: CreateRfqDto, actor: RfqActor): Promise<RfqResponseDto> {
    this.access.assertBuyer(actor);
    const project = await this.assertProject(organizationId, dto.projectId, actor);
    const clientId = dto.clientId !== undefined ? dto.clientId : project.clientId;
    if (clientId) await this.assertClient(organizationId, clientId);
    const vendors = await this.assertVendors(organizationId, dto.vendorIds ?? []);
    this.assertBidClosing(dto.bidClosingDate);
    RfqService.assertSealedType(dto.sealedBid === true, dto.ndaScope ?? null);
    this.assertLetter({ vendorCount: vendors.length, bidClosingDate: dto.bidClosingDate ?? null });
    const materialSource = dto.materialSource ?? RfqItemSource.MATERIAL_REQUISITION;

    const requisitions = await this.assertRequisitions(organizationId, dto.requisitionIds ?? [], project.id);
    this.assertSource(materialSource, requisitions.length, dto.items ?? [], dto.ndaScope ?? null);
    const items = await this.resolveItems(organizationId, requisitions, dto.items ?? [], null);
    const compliances = this.resolveCompliances(dto.compliances ?? []);
    const documents = this.resolveDocuments(dto.documents ?? [], requisitions);
    const checklist = dto.checklist !== undefined ? RfqService.resolveChecklist(dto.checklist) : RfqService.resolveChecklist(RFQ_DEFAULT_CHECKLIST);
    const defaults = await this.defaults(actor);

    const saved = await this.masterCodeService.withGeneratedCode(organizationId, MasterSequenceKey.RFQ, async (code, queryRunner) => {
      const manager = queryRunner.manager;
      // Typed by the user, or the project's next number (ANT0000001).
      const rfqNumber = blank(dto.rfqNumber) ?? await this.nextRfqNumber(queryRunner, organizationId, project.id);
      await this.assertNumberFree(manager, organizationId, rfqNumber, null);

      // The RFQ joins the workflow of the requisition it was raised from.
      const trackingId = requisitions.find((r) => r.trackingId)?.trackingId ?? this.tracking.generateTrackingId(organizationId);
      const master = await manager.save(RfqMaster, manager.create(RfqMaster, {
        organizationId, code, rfqNumber, latestRevisionNo: 0, createdBy: actor.email,
      }));

      const rfq = await manager.save(Rfq, manager.create(Rfq, {
        ...this.textColumns(dto),
        subject: blank(dto.subject) ?? defaults.subject,
        content: blank(dto.content) ?? defaults.content,
        instructionsToBidders: dto.instructionsToBidders !== undefined ? blank(dto.instructionsToBidders) : defaults.instructionsToBidders,
        dguid: uuidv4(),
        organizationId,
        code,
        rfqNumber,
        revisionNo: 0,
        masterId: master.id,
        isLatestRevision: true,
        issueDate: today(),
        projectId: project.id,
        clientId: clientId ?? null,
        contactName: defaults.contactName,
        contactEmail: defaults.contactEmail,
        contactPhone: defaults.contactPhone,
        bidClosingDate: dto.bidClosingDate ?? null,
        sealedBid: dto.sealedBid === true,
        ndaScope: dto.ndaScope ?? null,
        materialSource,
        status: RfqStatus.DRAFT,
        trackingId,
        createdBy: actor.email,
        updatedBy: actor.email,
      }));
      await manager.update(RfqMaster, { id: master.id }, { latestRevisionId: rfq.id });

      await this.writeRequisitions(manager, rfq, requisitions);
      await this.linkUploadedLines(manager, rfq, items, documents, actor);
      await this.writeItems(manager, rfq, items);
      await this.writeCompliances(manager, rfq, compliances, requisitions, []);
      await this.writeChecklist(manager, rfq, checklist);
      await this.writeDocuments(manager, rfq, documents, actor.email);
      await this.writeVendors(manager, rfq, vendors);
      await this.record(manager, rfq, actor, WorkflowAction.CREATED, null, RfqStatus.DRAFT, {
        requisitions: requisitions.map((r) => r.mrNumber), vendors: vendors.map((v) => v.vendorName),
      });
      return rfq;
    }).catch((err) => this.rethrow(err, 'create'));

    this.logger.log(`RFQ ${saved.rfqNumber} created by ${actor.email}`, RfqService.name);
    return this.findOne(organizationId, saved.id, actor);
  }

  /**
   * The latest revision only. A draft can change entirely (the RFQ number only
   * on Rev 0). Once issued, only the compliance requirements can still change
   * (until the revision is completed or approved) — the vendors' answers to
   * the requirements kept are preserved.
   */
  async update(organizationId: string, id: string, dto: UpdateRfqDto, actor: RfqActor): Promise<RfqResponseDto> {
    this.access.assertBuyer(actor);
    const rfq = await this.loadOrThrow(organizationId, id, { requisitions: true, compliances: true });
    this.assertLatest(rfq);
    const draft = rfq.status === RfqStatus.DRAFT;
    if (!draft) {
      const others = Object.keys(dto).filter((k) => k !== 'compliances' && (dto as Record<string, unknown>)[k] !== undefined);
      if (others.length || !RFQ_COMPLIANCE_EDITABLE_STATUSES.includes(rfq.status)) {
        throw new ConflictException(
          RFQ_COMPLIANCE_EDITABLE_STATUSES.includes(rfq.status)
            ? 'This revision has been issued — only its compliance requirements can still change. Create a New Version to change anything else.'
            : `This revision is ${rfq.status.toLowerCase()} and can no longer change.`,
        );
      }
    }

    const projectId = dto.projectId ?? rfq.projectId;
    const project = await this.assertProject(organizationId, projectId, actor);
    if (dto.clientId) await this.assertClient(organizationId, dto.clientId);
    const vendors = dto.vendorIds !== undefined ? await this.assertVendors(organizationId, dto.vendorIds) : null;
    if (dto.bidClosingDate !== undefined) this.assertBidClosing(dto.bidClosingDate);
    if (draft && (dto.sealedBid !== undefined || dto.ndaScope !== undefined)) {
      RfqService.assertSealedType(dto.sealedBid !== undefined ? dto.sealedBid : rfq.sealedBid, dto.ndaScope !== undefined ? dto.ndaScope : rfq.ndaScope);
    }
    if (dto.rfqNumber !== undefined && rfq.revisionNo > 0 && (blank(dto.rfqNumber) ?? rfq.code) !== rfq.rfqNumber) {
      throw new BadRequestException('The RFQ number stays the same across revisions');
    }

    if (draft) {
      this.assertLetter({
        vendorCount: vendors ? vendors.length : null,
        bidClosingDate: dto.bidClosingDate !== undefined ? dto.bidClosingDate : undefined,
        rfqNumber: dto.rfqNumber !== undefined && rfq.revisionNo === 0 ? dto.rfqNumber : undefined,
      });
    }
    const materialSource = dto.materialSource ?? rfq.materialSource ?? RfqItemSource.MATERIAL_REQUISITION;
    if (dto.materialSource !== undefined && dto.materialSource !== rfq.materialSource && dto.items === undefined) {
      throw new BadRequestException('Send the price-schedule items together with the new material source');
    }

    const requisitionIds = dto.requisitionIds ?? rfq.requisitions.map((r) => r.requisitionId);
    const requisitions = await this.assertRequisitions(organizationId, requisitionIds, project.id);
    const typeOfBid = dto.ndaScope !== undefined ? dto.ndaScope : rfq.ndaScope;
    if (draft && (dto.items !== undefined || dto.requisitionIds !== undefined || dto.materialSource !== undefined)) {
      this.assertSource(materialSource, requisitions.length, dto.items ?? [], typeOfBid ?? null);
    } else if (draft) {
      this.assertSourceType(materialSource, typeOfBid ?? null);
    }
    const except = await this.exclusionFor(organizationId, rfq.id);
    const items = dto.items !== undefined || dto.requisitionIds !== undefined
      ? await this.resolveItems(organizationId, requisitions, dto.items ?? [], except)
      : null;
    const compliances = dto.compliances !== undefined ? this.resolveCompliances(dto.compliances) : null;
    const documents = dto.documents !== undefined ? this.resolveDocuments(dto.documents, requisitions) : null;
    const checklist = dto.checklist !== undefined ? RfqService.resolveChecklist(dto.checklist) : null;

    await this.dataSource.transaction(async (manager) => {
      if (draft) {
        const rfqNumber = dto.rfqNumber !== undefined && rfq.revisionNo === 0 ? (blank(dto.rfqNumber) ?? rfq.rfqNumber) : rfq.rfqNumber;
        if (rfqNumber !== rfq.rfqNumber) {
          await this.assertNumberFree(manager, organizationId, rfqNumber, rfq.masterId);
          if (rfq.masterId) await manager.update(RfqMaster, { id: rfq.masterId }, { rfqNumber });
        }
        Object.assign(rfq, this.textColumns(dto), {
          rfqNumber,
          projectId,
          ...(dto.clientId !== undefined ? { clientId: dto.clientId } : {}),
          ...(dto.bidClosingDate !== undefined ? { bidClosingDate: dto.bidClosingDate } : {}),
          ...(dto.sealedBid !== undefined ? { sealedBid: dto.sealedBid } : {}),
          ...(dto.ndaScope !== undefined ? { ndaScope: dto.ndaScope } : {}),
          materialSource,
        });
      }
      rfq.updatedBy = actor.email;
      const { requisitions: _r, compliances: existing, ...columns } = rfq;
      await manager.save(Rfq, columns as Rfq);

      if (dto.requisitionIds !== undefined) {
        await manager.delete(RfqRequisition, { rfqId: rfq.id });
        await this.writeRequisitions(manager, rfq, requisitions);
      }
      if (items) {
        await this.linkUploadedLines(manager, rfq, items, documents ?? await manager.find(RfqDocument, {
          where: { rfqId: rfq.id, section: RfqDocumentSection.MATERIAL_LIST },
          select: { id: true, documentUrl: true, section: true, fileName: true, mimeType: true },
        }), actor);
        await manager.delete(RfqItem, { rfqId: rfq.id });
        await this.writeItems(manager, rfq, items);
      }
      if (compliances) await this.writeCompliances(manager, rfq, compliances, requisitions, existing ?? []);
      if (checklist) {
        await manager.delete(RfqChecklistItem, { rfqId: rfq.id });
        await this.writeChecklist(manager, rfq, checklist);
      }
      if (documents) {
        await manager.createQueryBuilder().delete().from(RfqDocument)
          .where('rfqId = :rfqId AND rfqVendorId IS NULL AND section IN (:...sections)', {
            rfqId: rfq.id, sections: BUYER_DOCUMENT_SECTIONS as RfqDocumentSection[],
          }).execute();
        await this.writeDocuments(manager, rfq, documents, actor.email);
      }
      if (vendors) {
        // A draft's vendors have not been sent anything: the list is simply replaced.
        await manager.delete(RfqVendor, { rfqId: rfq.id });
        await this.writeVendors(manager, rfq, vendors);
      }
      if (!draft) {
        await this.record(manager, rfq, actor, WorkflowAction.UPDATED, rfq.status, rfq.status, { changed: ['compliances'] });
      }
    }).catch((err) => this.rethrow(err, 'update'));

    return this.findOne(organizationId, id, actor);
  }

  // ── Revisions ────────────────────────────────────────────────────

  /**
   * New Version: a draft copy of the latest (issued) revision with the next
   * revision number — the package, items, compliance requirements, documents
   * and vendors. The master row is locked while the number is taken, so two
   * users cannot create the same revision. The older revision stays as it is
   * (vendors can still answer it) until the new one is issued.
   */
  async createRevision(organizationId: string, id: string, actor: RfqActor): Promise<RfqResponseDto> {
    this.access.assertBuyer(actor);
    const created = await this.dataSource.transaction(async (manager) => {
      const source = await manager.findOne(Rfq, { where: { id, organizationId, isDeleted: false } });
      if (!source) throw new NotFoundException('RFQ not found');
      if (!source.masterId) throw new ConflictException('This RFQ is still being migrated — try again in a moment.');
      const master = await manager.findOne(RfqMaster, { where: { id: source.masterId }, lock: { mode: 'pessimistic_write' } });
      if (!master) throw new NotFoundException('RFQ not found');
      if (master.latestRevisionId !== source.id) {
        throw new ConflictException(`A newer revision (Rev ${master.latestRevisionNo}) exists — create the new version from it.`);
      }
      if (!this.canRevise(source)) {
        throw new ConflictException(source.status === RfqStatus.DRAFT
          ? 'This revision is still a draft — issue it (or edit it) instead of creating a new version.'
          : `A ${source.status.toLowerCase()} revision cannot be revised.`);
      }

      const full = await manager.findOne(Rfq, {
        where: { id: source.id },
        relations: { requisitions: true, items: true, compliances: true, documents: true, vendors: true, checklist: true },
        relationLoadStrategy: 'query',
      });
      const revisionNo = master.latestRevisionNo + 1;
      const copied = Object.fromEntries(COPIED_COLUMNS.map((k) => [k, (full as unknown as Record<string, unknown>)[k]]));
      const next = await manager.save(Rfq, manager.create(Rfq, {
        ...copied,
        dguid: uuidv4(),
        revisionNo,
        isLatestRevision: true,
        previousRevisionId: source.id,
        issueDate: today(),
        status: RfqStatus.DRAFT,
        createdBy: actor.email,
        updatedBy: actor.email,
      } as Partial<Rfq>));

      for (const r of full!.requisitions ?? []) {
        await manager.save(RfqRequisition, manager.create(RfqRequisition, {
          organizationId, rfqId: next.id, requisitionId: r.requisitionId, mrNumber: r.mrNumber, sequence: r.sequence,
        }));
      }
      for (const i of full!.items ?? []) {
        const { id: _id, rfqId: _rid, rfq: _rfq, createdAt: _c, updatedAt: _u, ...item } = i;
        await manager.save(RfqItem, manager.create(RfqItem, {
          ...item, rfqId: next.id, unitPrice: null, totalPrice: null, exchangeRate: null, totalPriceUsd: null,
          deliveryDuration: null, remarks: null,
        }));
      }
      for (const c of (full!.compliances ?? []).sort((a, b) => a.sequence - b.sequence)) {
        await manager.save(RfqCompliance, manager.create(RfqCompliance, {
          organizationId, rfqId: next.id, sequence: c.sequence, requirement: c.requirement,
          sourceComplianceId: c.sourceComplianceId, sourceRequisitionId: c.sourceRequisitionId, sourceMrNumber: c.sourceMrNumber,
          vendorResponse: null, compliant: null, remarks: null,
        }));
      }
      // The new revision starts from this revision's checklist (editable again until it is issued).
      await this.writeChecklist(manager, next, checklistTemplate(full!));
      for (const d of (full!.documents ?? []).filter((x) => !x.rfqVendorId && BUYER_DOCUMENT_SECTIONS.includes(x.section))) {
        const { id: _id, rfqId: _rid, rfq: _rfq, uploadedAt: _u, ...doc } = d;
        await manager.save(RfqDocument, manager.create(RfqDocument, { ...doc, rfqId: next.id }));
      }
      for (const v of (full!.vendors ?? []).sort((a, b) => a.sequence - b.sequence)) {
        await manager.save(RfqVendor, manager.create(RfqVendor, {
          organizationId, rfqId: next.id, vendorId: v.vendorId, sequence: v.sequence,
          status: RfqVendorStatus.INVITED, emailStatus: RfqEmailStatus.NOT_SENT,
        }));
      }

      await manager.update(Rfq, { id: source.id }, { isLatestRevision: false });
      await manager.update(RfqMaster, { id: master.id }, { latestRevisionId: next.id, latestRevisionNo: revisionNo });
      await this.record(manager, next, actor, WorkflowAction.REVISED, null, RfqStatus.DRAFT, {
        fromRevisionNo: source.revisionNo, revisionNo,
      });
      return next;
    }).catch((err) => this.rethrow(err, 'create a new version of'));

    this.logger.log(`RFQ ${created.rfqNumber} Rev ${created.revisionNo} created by ${actor.email}`, RfqService.name);
    return this.findOne(organizationId, created.id, actor);
  }

  // ── Issue & vendor emails ────────────────────────────────────────

  /**
   * DRAFT → ISSUED: every selected vendor is emailed separately (the others'
   * addresses never shown) with Acknowledge and View buttons. Each vendor's
   * checklist (and the requisitions' deviations as its starting technical
   * deviations) is prepared. Older revisions of the RFQ become SUPERSEDED.
   */
  async issue(organizationId: string, id: string, actor: RfqActor): Promise<RfqResponseDto> {
    this.access.assertBuyer(actor);
    const rfq = await this.rfqRepo.findOne({
      where: { id, organizationId, isDeleted: false },
      relations: { vendors: { vendor: true }, items: true, requisitions: true, checklist: true },
      relationLoadStrategy: 'query',
    });
    if (!rfq) throw new NotFoundException('RFQ not found');
    this.assertLatest(rfq);
    if (rfq.status !== RfqStatus.DRAFT) throw new ConflictException('Only a draft revision can be issued');
    // Each vendor answers the checklist as the buyer left it.
    const checklistItems = checklistTemplate(rfq);

    const issues = this.issueBlockers(rfq);
    if (issues.length) throw new BadRequestException(`Before issuing the RFQ, ${issues.join('; ')}.`);
    let reservations: Array<Record<string, unknown>> = [];

    const now = new Date();
    const fromStatus = rfq.status;
    const requisitionLines = (rfq.items ?? []).filter((i) => i.requisitionItemId);
    await this.dataSource.transaction(async (manager) => {
      // Reserve the requisition quantities first: the lines are locked, so a
      // concurrent issue of another RFQ waits and then sees this reservation.
      const allocations = await this.allocation.reserve(manager, organizationId, requisitionLines.map((i) => ({
        requisitionItemId: i.requisitionItemId!,
        quantity: Number(i.rfqQuantity),
        label: `${i.mrNumber} line ${i.lineNumber} (${i.itemCode})`,
      })), { rfqId: rfq.id, masterId: rfq.masterId });
      reservations = requisitionLines.map((i) => {
        const a = allocations.get(i.requisitionItemId!);
        return {
          mrNumber: i.mrNumber, requisitionItemId: i.requisitionItemId, itemCode: i.itemCode, reserved: Number(i.rfqQuantity),
          balanceBefore: a?.balance ?? null, balanceAfter: a ? round(a.balance - Number(i.rfqQuantity), 3) : null,
        };
      });
      await manager.update(Rfq, { id: rfq.id }, {
        status: RfqStatus.ISSUED, issueDate: today(), issuedAt: now, issuedBy: actor.email, updatedBy: actor.email,
      });
      const mrDeviations = rfq.requisitions?.length
        ? await manager.find(MaterialRequisitionDeviation, {
          where: { requisitionId: In(rfq.requisitions.map((r) => r.requisitionId)) }, order: { sequence: 'ASC' },
        })
        : [];
      for (const v of rfq.vendors) {
        await manager.update(RfqVendor, { id: v.id }, {
          status: RfqVendorStatus.ISSUED, issuedAt: now, emailStatus: RfqEmailStatus.PENDING, emailTo: v.vendor.email,
          emailError: null,
        });
        await manager.delete(RfqVendorChecklistItem, { rfqVendorId: v.id });
        for (const [index, c] of checklistItems.entries()) {
          await manager.save(RfqVendorChecklistItem, manager.create(RfqVendorChecklistItem, {
            organizationId, rfqVendorId: v.id, section: c.section, key: c.key, label: c.label, sequence: index + 1,
            provided: null, reason: null,
          }));
        }
        await manager.delete(RfqVendorDeviation, { rfqVendorId: v.id });
        for (const [index, d] of mrDeviations.entries()) {
          await manager.save(RfqVendorDeviation, manager.create(RfqVendorDeviation, {
            organizationId, rfqVendorId: v.id, category: RfqDeviationCategory.TECHNICAL, sequence: index + 1,
            sourceDeviationId: d.id, clauseNo: d.clauseNo, rfqRequirement: d.rfqRequirement,
            vendorDeviation: !!d.vendorDeviation, justification: d.justification ?? null,
          }));
        }
      }
      // Older revisions become read-only history (their responses with them).
      if (rfq.masterId) {
        await manager.createQueryBuilder().update(Rfq)
          .set({ status: RfqStatus.SUPERSEDED, supersededAt: now, isLatestRevision: false })
          .where('masterId = :masterId AND id <> :id AND is_deleted = 0', { masterId: rfq.masterId, id: rfq.id })
          .andWhere('status NOT IN (:...closed)', { closed: [RfqStatus.CANCELLED, RfqStatus.SUPERSEDED, RfqStatus.DRAFT] })
          .execute();
      }
      rfq.status = RfqStatus.ISSUED;
      await this.record(manager, rfq, actor, WorkflowAction.ISSUED, fromStatus, RfqStatus.ISSUED, {
        revisionNo: rfq.revisionNo, vendors: rfq.vendors.map((v) => v.vendor.vendorName),
        // Audit of the quantity allocation (this revision's reservation replaces any older revision's).
        reservations,
        materialMasterLines: (rfq.items ?? []).filter((i) => !i.requisitionItemId).length,
      });
    }).catch((err) => this.rethrow(err, 'issue'));

    this.logger.log(`RFQ ${rfq.rfqNumber} Rev ${rfq.revisionNo} issued to ${rfq.vendors.length} vendor(s) by ${actor.email}`, RfqService.name);
    // Emails go out one by one after the response; each vendor's delivery is tracked on its row.
    void this.deliverVendorEmails(organizationId, rfq.id, actor).catch((err) =>
      this.logger.error(`RFQ ${rfq.rfqNumber}: sending vendor emails failed: ${err instanceof Error ? err.message : String(err)}`,
        err instanceof Error ? err.stack : String(err)));
    return this.findOne(organizationId, id, actor);
  }

  /**
   * What must be in place before a draft is issued. Documents are optional.
   */
  issueBlockers(rfq: Rfq): string[] {
    const issues: string[] = [];
    const vendors = rfq.vendors ?? [];
    if (!vendors.length) issues.push('select at least one vendor');
    for (const v of vendors) {
      if (!v.vendor?.email) issues.push(`add an email address to vendor ${v.vendor?.vendorName ?? ''}`.trim());
      else if (v.vendor.vendorStatus !== VendorStatus.ACTIVE) issues.push(`vendor ${v.vendor.vendorName} is no longer active`);
    }
    if (!rfq.ndaScope) issues.push('choose the type of bid');
    else if (rfq.sealedBid && !SEALED_BID_TYPES.includes(rfq.ndaScope)) issues.push('turn off Sealed Bid or choose a Commercial / Technical and Commercial type of bid');
    if (!rfq.bidClosingDate) issues.push('set the bid closing date');
    else if (String(rfq.bidClosingDate).slice(0, 10) < earliestToday()) issues.push('move the bid closing date to today or later');
    if (!blank(rfq.subject)) issues.push('enter the subject');
    if (!rfq.items?.length) issues.push('add at least one item to the price schedule');
    return issues;
  }

  /**
   * Sends the RFQ email to each vendor still PENDING (or to `onlyRfqVendorId`),
   * one by one. A failure is recorded on that vendor's row and never stops the others.
   */
  async deliverVendorEmails(organizationId: string, rfqId: string, actor: RfqActor, onlyRfqVendorId?: string): Promise<void> {
    const rfq = await this.rfqRepo.findOne({
      where: { id: rfqId, organizationId },
      relations: { project: true, client: true, requisitions: true, items: true, vendors: { vendor: { addresses: true } } },
      relationLoadStrategy: 'query',
    });
    if (!rfq) return;
    const response = toResponse(rfq, {
      visibleVendors: [], shortDescriptions: new Map(), revisions: [], latestRevisionId: null,
      latestRevisionNo: rfq.revisionNo, history: [], permissions: null,
    });
    const targets = rfq.vendors.filter((v) => (onlyRfqVendorId ? v.id === onlyRfqVendorId : v.emailStatus === RfqEmailStatus.PENDING));
    for (const v of targets) {
      const entry = toVendorEntry(v);
      const result = await this.notifier.issued(response, entry, organizationId, { userId: actor.userId, email: actor.email });
      await this.rfqVendorRepo.update({ id: v.id }, {
        emailStatus: result.sent ? RfqEmailStatus.SENT : RfqEmailStatus.FAILED,
        emailTo: entry.vendorEmail,
        emailAttempts: (v.emailAttempts ?? 0) + 1,
        emailLastAttemptAt: new Date(),
        emailSentAt: result.sent ? new Date() : v.emailSentAt,
        emailError: result.sent ? null : (result.error ?? 'The email could not be sent').slice(0, 1000),
      });
    }
  }

  /** Sends the RFQ email to one vendor again (e.g. after a failure, or a corrected address). */
  async resendVendorEmail(organizationId: string, id: string, rfqVendorId: string, actor: RfqActor): Promise<RfqVendorEntryDto> {
    this.access.assertBuyer(actor);
    const rfq = await this.loadOrThrow(organizationId, id, { vendors: { vendor: true } });
    if (rfq.status !== RfqStatus.ISSUED) throw new ConflictException('Only an issued revision can be sent again');
    const v = rfq.vendors.find((x) => x.id === rfqVendorId);
    if (!v) throw new NotFoundException('This vendor is not on the RFQ');
    if (!v.vendor?.email) throw new BadRequestException(`Vendor ${v.vendor?.vendorName ?? ''} has no email address in the Vendor Master`);
    await this.rfqVendorRepo.update({ id: v.id }, { emailStatus: RfqEmailStatus.PENDING });
    await this.deliverVendorEmails(organizationId, rfq.id, actor, v.id);
    const fresh = await this.rfqVendorRepo.findOne({
      where: { id: v.id }, relations: { vendor: { addresses: true }, quotes: true, otherCharges: true },
    });
    return toVendorEntry(fresh!);
  }

  // ── Status & delete ──────────────────────────────────────────────

  /** Buyer: complete, approve or cancel the latest revision (RFQ_STATUS_TRANSITIONS). */
  async changeStatus(organizationId: string, id: string, dto: UpdateRfqStatusDto, actor: RfqActor): Promise<RfqResponseDto> {
    this.access.assertBuyer(actor);
    const rfq = await this.loadOrThrow(organizationId, id);
    this.assertLatest(rfq);
    if (!RFQ_STATUS_TRANSITIONS[rfq.status].includes(dto.status)) {
      throw new ConflictException(`An RFQ that is ${rfq.status.toLowerCase()} cannot be moved to ${dto.status.toLowerCase()}.`);
    }
    const fromStatus = rfq.status;
    // Cancelling an issued revision releases its reservation on the requisition lines.
    const releases = dto.status === RfqStatus.CANCELLED && RFQ_RESERVING_STATUSES.includes(fromStatus)
      ? (await this.itemRepo.find({ where: { rfqId: rfq.id } }))
        .filter((i) => i.requisitionItemId)
        .map((i) => ({ mrNumber: i.mrNumber, requisitionItemId: i.requisitionItemId, itemCode: i.itemCode, released: Number(i.rfqQuantity) }))
      : null;
    await this.dataSource.transaction(async (manager) => {
      await manager.update(Rfq, { id: rfq.id }, { status: dto.status, updatedBy: actor.email });
      rfq.status = dto.status;
      await this.record(manager, rfq, actor, WorkflowAction.STATUS_CHANGED, fromStatus, dto.status, releases ? { releases } : null);
    });
    return this.findOne(organizationId, id, actor);
  }

  /**
   * Only a draft can be deleted (soft delete). Deleting a draft New Version
   * makes the revision it was made from the latest again; deleting Rev 0
   * removes the RFQ.
   */
  async remove(organizationId: string, id: string, actor: RfqActor): Promise<void> {
    this.access.assertBuyer(actor);
    const rfq = await this.loadOrThrow(organizationId, id);
    if (rfq.status !== RfqStatus.DRAFT) throw new ConflictException('Only a draft RFQ can be deleted — cancel it instead.');
    this.assertLatest(rfq);
    await this.dataSource.transaction(async (manager) => {
      await manager.update(Rfq, { id: rfq.id }, { isDeleted: true, deletedAt: new Date(), deletedBy: actor.email, isLatestRevision: false });
      if (rfq.masterId) {
        const previous = rfq.previousRevisionId
          ? await manager.findOne(Rfq, { where: { id: rfq.previousRevisionId, isDeleted: false } })
          : null;
        if (previous) {
          await manager.update(Rfq, { id: previous.id }, { isLatestRevision: true });
          await manager.update(RfqMaster, { id: rfq.masterId }, { latestRevisionId: previous.id, latestRevisionNo: previous.revisionNo });
        } else {
          await manager.update(RfqMaster, { id: rfq.masterId }, { isDeleted: true, latestRevisionId: null });
        }
      }
      await this.record(manager, rfq, actor, WorkflowAction.DELETED, rfq.status, 'DELETED', { revisionNo: rfq.revisionNo });
    });
  }

  // ── Access ───────────────────────────────────────────────────────

  permissionsFor(rfq: Rfq, viewer: RfqViewer, own: RfqVendor | null, actor: RfqActor): RfqPermissionsDto {
    const latest = rfq.isLatestRevision !== false;
    const buyer = viewer === 'BUYER';
    const vendor = viewer === 'VENDOR' && !!own;
    const open = rfq.status === RfqStatus.ISSUED;
    return {
      viewer,
      canEditBuyer: buyer && latest && rfq.status === RfqStatus.DRAFT,
      canEditCompliance: buyer && latest && RFQ_COMPLIANCE_EDITABLE_STATUSES.includes(rfq.status),
      canEditVendor: vendor && open && [RfqVendorStatus.ACKNOWLEDGED, RfqVendorStatus.RESPONDED].includes(own!.status),
      canAcknowledge: vendor && open && own!.status === RfqVendorStatus.ISSUED,
      canIssue: buyer && latest && rfq.status === RfqStatus.DRAFT,
      canCreateRevision: buyer && this.canRevise(rfq),
      canShare: buyer && rfq.status !== RfqStatus.DRAFT,
      canResendEmail: buyer && open,
      allowedStatuses: buyer && latest ? [...RFQ_STATUS_TRANSITIONS[rfq.status]] : [],
      canDelete: buyer && latest && rfq.status === RfqStatus.DRAFT,
      viewerEmail: actor.email,
      rfqVendorId: vendor ? own!.id : null,
    };
  }

  /** New Version is possible on the latest revision once it has been issued (not while a draft, not when superseded). */
  private canRevise(rfq: Rfq): boolean {
    return rfq.isLatestRevision !== false && !!rfq.masterId
      && ![RfqStatus.DRAFT, RfqStatus.SUPERSEDED].includes(rfq.status);
  }

  private assertLatest(rfq: Rfq): void {
    if (rfq.isLatestRevision === false) {
      throw new ConflictException(`Rev ${rfq.revisionNo} is an older revision and is read-only — open the latest revision.`);
    }
  }

  private projectViewer(actor: RfqActor) {
    return { userId: actor.userId, email: actor.email, role: actor.role };
  }

  // ── Validation ───────────────────────────────────────────────────

  private async assertProject(organizationId: string, projectId: string, actor: RfqActor): Promise<Project> {
    const project = await this.projectRepo.findOne({ where: { id: projectId, organizationId, isDeleted: false } });
    if (!project) throw new BadRequestException('Selected project was not found');
    if (this.projectAccess && !(await this.projectAccess.canSee(organizationId, project, this.projectViewer(actor)))) {
      throw new BadRequestException('Selected project was not found');
    }
    return project;
  }

  private async assertClient(organizationId: string, clientId: string): Promise<void> {
    const client = await this.clientRepo.findOne({ where: { id: clientId, organizationId, isDeleted: false } });
    if (!client) throw new BadRequestException('Selected client was not found');
  }

  /** Active vendors, in the order given, each once. */
  private async assertVendors(organizationId: string, ids: string[]): Promise<Vendor[]> {
    if (new Set(ids).size !== ids.length) throw new BadRequestException('A vendor is selected twice');
    if (!ids.length) return [];
    const rows = await this.vendorRepo.find({ where: { id: In(ids), organizationId, isDeleted: false } });
    const byId = new Map(rows.map((v) => [v.id, v]));
    return ids.map((id) => {
      const v = byId.get(id);
      if (!v) throw new BadRequestException('A selected vendor was not found');
      if (v.vendorStatus !== VendorStatus.ACTIVE) {
        throw new BadRequestException(`Vendor ${v.vendorName} is not active and cannot receive an RFQ`);
      }
      return v;
    });
  }

  /**
   * The RFQ Letter's mandatory fields (checked on every draft save, like the
   * screen's Next button): at least one vendor and a bid closing date; an RFQ
   * number when one is sent (blank means the generated number). `undefined`
   * = not being changed.
   */
  private assertLetter(v: { vendorCount?: number | null; bidClosingDate?: string | null; rfqNumber?: string | null }): void {
    const missing: string[] = [];
    if (v.vendorCount === 0) missing.push('select at least one vendor (To)');
    if (v.bidClosingDate === null || v.bidClosingDate === '') missing.push('set the bid closing date');
    if (v.rfqNumber !== undefined && v.rfqNumber !== null && v.rfqNumber.trim() && !RFQ_NUMBER_PATTERN.test(v.rfqNumber.trim())) {
      missing.push('enter a valid RFQ number');
    }
    if (missing.length) throw new BadRequestException(`RFQ Letter: ${missing.join('; ')}.`);
  }

  /**
   * Every line follows the RFQ's material source: requisition lines (from the
   * selected requisitions) or Material Master lines (no requisition) — never both.
   */
  private assertSource(source: RfqItemSource, requisitionCount: number, items: RfqItemDto[], typeOfBid: RfqTypeOfBid | null): void {
    const sourceOf = (it: RfqItemDto) => it.source ?? RfqItemSource.MATERIAL_REQUISITION;
    this.assertSourceType(source, typeOfBid);
    if (source === RfqItemSource.FILE_UPLOAD) {
      if (requisitionCount) {
        throw new BadRequestException('The material source is Upload File — remove the material requisitions, or switch the source to Material Requisition');
      }
      if (items.some((it) => sourceOf(it) !== RfqItemSource.FILE_UPLOAD)) {
        throw new BadRequestException('The material source is Upload File — every price-schedule line must come from the uploaded material list');
      }
    } else if (source === RfqItemSource.MATERIAL_MASTER) {
      if (requisitionCount) {
        throw new BadRequestException('The material source is Material Master — remove the material requisitions, or switch the source to Material Requisition');
      }
      if (items.some((it) => sourceOf(it) !== RfqItemSource.MATERIAL_MASTER)) {
        throw new BadRequestException('The material source is Material Master — every price-schedule line must come from the Material Master');
      }
    } else if (items.some((it) => sourceOf(it) !== RfqItemSource.MATERIAL_REQUISITION)) {
      throw new BadRequestException('The material source is Material Requisition — every price-schedule line must come from a selected requisition');
    }
  }

  /** Purchase Orders wait for their module. Every other source is open to every type of bid. */
  private assertSourceType(source: RfqItemSource, _typeOfBid: RfqTypeOfBid | null): void {
    if (!AVAILABLE_ITEM_SOURCES.includes(source)) throw new BadRequestException(PURCHASE_ORDER_SOURCE_MESSAGE);
  }

  // ── RFQ numbers: project prefix + 7-digit sequence per project ──

  /** "ANT" for "Anthur Pharma": the first three letters / digits of the project name, upper case. */
  static rfqNumberPrefix(projectName: string | null | undefined): string {
    return RfqService.prefixCandidates(projectName)[0];
  }

  /**
   * Prefixes to try for a project, best first: the first three characters of
   * the name ("ONGC South Field Development" → ONG), the initials of its words
   * (OSF), the first two characters with the initial of a later word (ONS, ONF,
   * OND), the first character with two of a later word (OSO, OFI, ODE), then
   * the first two characters with any letter / digit.
   */
  static prefixCandidates(projectName: string | null | undefined): string[] {
    const words = (projectName ?? '').normalize('NFKD').toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
    const clean = words.join('');
    if (!clean) return ['RFQ', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'.split('').map((c) => `RF${c}`)];
    const head = clean.slice(0, 3).padEnd(3, 'X');
    const out: string[] = [head];
    const later = words.slice(1);
    if (words.length >= 3) out.push(words.slice(0, 3).map((w) => w[0]).join(''));
    for (const w of later) out.push(clean.slice(0, 2).padEnd(2, 'X') + w[0]);
    for (const w of later) if (w.length >= 2) out.push(clean[0] + w.slice(0, 2));
    for (const c of clean.slice(3)) out.push(clean.slice(0, 2).padEnd(2, 'X') + c);
    for (const c of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789') out.push(clean.slice(0, 2).padEnd(2, 'X') + c);
    for (const a of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') for (const b of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') out.push(clean[0] + a + b);
    return [...new Set(out)];
  }

  private static rfqNumberKey(projectId: string): string { return `RFQ_NO:${projectId}`; }

  /**
   * The project's document prefix. A stored one is kept for good. Otherwise the
   * first candidate no other project of the organization uses — neither as its
   * stored prefix nor in its RFQ numbers (numbers of projects created before
   * prefixes were stored). With `assign` it is saved on the project (inside the
   * create transaction; the unique index settles a race between two projects).
   */
  private async projectPrefix(manager: EntityManager, organizationId: string, projectId: string, assign: boolean): Promise<string> {
    const project = await manager.findOne(Project, { where: { id: projectId, organizationId }, select: { id: true, projectName: true, documentPrefix: true } });
    if (!project) throw new NotFoundException('Project not found');
    if (project.documentPrefix) return project.documentPrefix;
    const stored = await manager.find(Project, {
      where: { organizationId, id: Not(projectId) }, select: { id: true, documentPrefix: true },
    });
    const takenByStored = new Set(stored.map((p) => p.documentPrefix).filter((p): p is string => !!p));
    for (const candidate of RfqService.prefixCandidates(project.projectName)) {
      if (takenByStored.has(candidate)) continue;
      if (await this.prefixUsedByOtherProject(manager, organizationId, projectId, candidate)) continue;
      if (!assign) return candidate;
      try {
        const saved = await manager.update(Project, { id: projectId, documentPrefix: IsNull() }, { documentPrefix: candidate });
        if (saved.affected) return candidate;
        // Assigned meanwhile by a parallel request.
        const now = await manager.findOne(Project, { where: { id: projectId }, select: { id: true, documentPrefix: true } });
        if (now?.documentPrefix) return now.documentPrefix;
      } catch (err) {
        if ((err as { code?: string })?.code !== 'ER_DUP_ENTRY') throw err;
        // Another project took it in the same moment: try the next one.
      }
    }
    throw new ConflictException('Could not find a free RFQ number prefix for the project — type the RFQ number');
  }

  /** Another project has an RFQ numbered <prefix><7 digits> (this project does not). */
  private async prefixUsedByOtherProject(manager: EntityManager, organizationId: string, projectId: string, prefix: string): Promise<boolean> {
    const pattern = `^${prefix}[0-9]{${RFQ_NUMBER_DIGITS}}$`;
    const [row]: Array<{ mine: number | string | null; others: number | string | null }> = await manager.query(
      'SELECT SUM(projectId = ?) AS mine, SUM(projectId <> ?) AS others FROM rfqs WHERE organizationId = ? AND is_deleted = 0 AND rfqNumber REGEXP ?',
      [projectId, projectId, organizationId, pattern],
    );
    const mine = Number(row?.mine ?? 0) > 0;
    const others = Number(row?.others ?? 0) > 0;
    return others && !mine;
  }

  /** What the next generated number will be (display only — not reserved). */
  private async previewRfqNumber(organizationId: string, projectId: string): Promise<string> {
    const prefix = await this.projectPrefix(this.dataSource.manager, organizationId, projectId, false);
    const seq = await this.masterCodeService.previewCode(organizationId, RfqService.rfqNumberKey(projectId), RFQ_NUMBER_DIGITS);
    return prefix + seq;
  }

  /**
   * The project's next RFQ number, inside the create transaction (the counter
   * row is locked, so two buyers never get the same number). A number already
   * taken — typed by hand — is skipped.
   */
  private async nextRfqNumber(queryRunner: QueryRunner, organizationId: string, projectId: string): Promise<string> {
    const prefix = await this.projectPrefix(queryRunner.manager, organizationId, projectId, true);
    for (let attempt = 0; attempt < 100; attempt++) {
      const seq = await this.masterCodeService.generateCode(queryRunner, organizationId, RfqService.rfqNumberKey(projectId), RFQ_NUMBER_DIGITS);
      const candidate = prefix + seq;
      const used = await queryRunner.manager.count(RfqMaster, { where: { organizationId, rfqNumber: candidate, isDeleted: false } })
        + await queryRunner.manager.count(Rfq, { where: { organizationId, rfqNumber: candidate, isDeleted: false } });
      if (!used) return candidate;
    }
    throw new ConflictException('Could not find a free RFQ number — type one');
  }

  /** Sealed Bid only with a priced type of bid (Commercial, Technical and Commercial). */
  static assertSealedType(sealedBid: boolean, ndaScope: RfqNdaScope | null): void {
    if (sealedBid && ndaScope && !SEALED_BID_TYPES.includes(ndaScope)) throw new BadRequestException(SEALED_BID_TYPE_MESSAGE);
  }

  private assertBidClosing(date: string | null | undefined): void {
    if (date && date.slice(0, 10) < earliestToday()) throw new BadRequestException('The bid closing date must be today or later');
  }

  /** RFQ numbers are unique per organization (across RFQs — revisions share theirs). */
  private async assertNumberFree(manager: EntityManager, organizationId: string, rfqNumber: string, exceptMasterId: string | null): Promise<void> {
    const taken = await manager.count(RfqMaster, {
      where: { organizationId, rfqNumber, isDeleted: false, ...(exceptMasterId ? { id: Not(exceptMasterId) } : {}) },
    });
    const legacy = await manager.count(Rfq, {
      where: { organizationId, rfqNumber, isDeleted: false, ...(exceptMasterId ? { masterId: Not(exceptMasterId) } : {}) },
    });
    if (taken || legacy) throw new ConflictException(`RFQ number ${rfqNumber} is already in use`);
  }

  /** Approved requisitions of the RFQ's project, in the order given. */
  private async assertRequisitions(organizationId: string, ids: string[], projectId: string): Promise<MaterialRequisition[]> {
    if (!ids.length) return [];
    const rows = await this.mrRepo.find({ where: { id: In(ids), organizationId, isDeleted: false } });
    const byId = new Map(rows.map((r) => [r.id, r]));
    const ordered = ids.map((id) => byId.get(id));
    if (ordered.some((r) => !r)) throw new BadRequestException('A selected material requisition was not found');
    for (const mr of ordered as MaterialRequisition[]) {
      if (mr.status !== MaterialRequisitionStatus.APPROVED) {
        throw new BadRequestException(`Material requisition ${mr.mrNumber} is not approved`);
      }
      if (mr.projectId !== projectId) {
        throw new BadRequestException(`Material requisition ${mr.mrNumber} belongs to another project`);
      }
    }
    return ordered as MaterialRequisition[];
  }

  /**
   * Price-schedule lines, from two sources:
   * - MATERIAL_REQUISITION: a line of one of the chosen requisitions, within its
   *   balance (requested − stock − in progress on other issued RFQs − ordered;
   *   drafts reserve nothing, and this RFQ's own revisions do not count).
   * - MATERIAL_MASTER: an active material picked straight from the Material
   *   Master (no requisition, no balance).
   * A material appears once: a Material Master line may not repeat a material
   * already on the RFQ (from a requisition or the master).
   */
  private async resolveItems(
    organizationId: string, requisitions: MaterialRequisition[], items: RfqItemDto[], except: Exclusion | null,
  ): Promise<Array<Omit<RfqItem, 'id' | 'rfqId' | 'rfq' | 'organizationId' | 'createdAt' | 'updatedAt'>>> {
    if (!items.length) return [];
    const sourceOf = (it: RfqItemDto) => it.source ?? RfqItemSource.MATERIAL_REQUISITION;
    const mrRows = items.filter((it) => sourceOf(it) === RfqItemSource.MATERIAL_REQUISITION);
    const masterRows = items.filter((it) => sourceOf(it) === RfqItemSource.MATERIAL_MASTER);

    const ids = mrRows.map((i) => i.requisitionItemId as string);
    if (new Set(ids).size !== ids.length) throw new BadRequestException('A requisition line is listed twice in the price schedule');
    const lines = ids.length ? await this.mrItemRepo.find({ where: { id: In(ids), organizationId } }) : [];
    const byId = new Map(lines.map((l) => [l.id, l]));
    const mrs = new Map(requisitions.map((r) => [r.id, r]));
    const allocations: Map<string, LineAllocation> = await this.allocation.forLines(organizationId, ids, except as AllocationExclusion | null);

    const materialIds = masterRows.map((i) => i.materialId as string);
    const materials = materialIds.length
      ? await this.materialRepo.find({
        where: { id: In(materialIds), organizationId, isDeleted: false }, relations: { unitOfMeasurement: true },
      })
      : [];
    const materialById = new Map(materials.map((m) => [m.id, m]));

    // Materials brought in from requisitions — a Material Master line may not repeat them.
    const fromRequisitions = new Map<string, string>();
    for (const it of mrRows) {
      const line = byId.get(it.requisitionItemId as string);
      if (line) fromRequisitions.set(line.materialId, line.materialCode);
    }
    const fromMaster = new Set<string>();

    return items.map((it, index) => {
      const base = { unitPrice: null, totalPrice: null, exchangeRate: null, totalPriceUsd: null, deliveryDuration: null, remarks: null, materialListUrl: null as string | null };
      if (sourceOf(it) === RfqItemSource.FILE_UPLOAD) {
        const description = it.description?.trim();
        const uom = it.uom?.trim();
        if (!description || !uom) throw new BadRequestException(`Price-schedule line ${index + 1}: enter the description and UOM`);
        return {
          ...base,
          lineNumber: index + 1,
          source: RfqItemSource.FILE_UPLOAD,
          requisitionId: null,
          mrNumber: null,
          requisitionItemId: null,
          // Linked to (or added to) the Material Master when saved — see RfqMaterialLinkService.
          materialId: null as string | null,
          itemCode: it.itemCode?.trim() || '',
          description,
          uom,
          mrQuantity: null,
          rfqQuantity: it.rfqQuantity,
          materialListUrl: it.materialListUrl?.trim() || null,
        };
      }
      if (sourceOf(it) === RfqItemSource.MATERIAL_MASTER) {
        const m = materialById.get(it.materialId as string);
        if (!m) throw new BadRequestException(`Price-schedule line ${index + 1}: the material was not found in the Material Master`);
        if (m.status !== MaterialStatus.ACTIVE) throw new BadRequestException(`Material ${m.code} is not active and cannot be quoted`);
        if (fromRequisitions.has(m.id)) {
          throw new BadRequestException(`${m.code}: This material is already selected in the RFQ through a Material Requisition.`);
        }
        if (fromMaster.has(m.id)) throw new BadRequestException(`${m.code}: This material is already selected in the RFQ.`);
        fromMaster.add(m.id);
        return {
          ...base,
          lineNumber: index + 1,
          source: RfqItemSource.MATERIAL_MASTER,
          requisitionId: null,
          mrNumber: null,
          requisitionItemId: null,
          materialId: m.id,
          itemCode: m.code,
          description: m.shortDescription,
          uom: m.unitOfMeasurement?.symbol || m.unitOfMeasurement?.code || null,
          mrQuantity: null,
          rfqQuantity: it.rfqQuantity,
        };
      }
      const line = byId.get(it.requisitionItemId as string);
      const mr = line ? mrs.get(line.requisitionId) : undefined;
      if (!line || !mr) throw new BadRequestException('A price-schedule line does not belong to the selected requisitions');
      const balance = allocations.get(line.id)?.balance ?? Number(line.requestedQty);
      if (balance <= 0) {
        throw new BadRequestException(
          `${mr.mrNumber} line ${line.lineNumber} (${line.materialCode}): This Material Requisition is already In Progress / Closed. No balance quantity is available for a new RFQ.`,
        );
      }
      if (it.rfqQuantity > balance + 1e-9) {
        throw new BadRequestException(
          `${mr.mrNumber} line ${line.lineNumber} (${line.materialCode}): RFQ quantity ${it.rfqQuantity} is more than the balance of ${balance}`,
        );
      }
      return {
        ...base,
        lineNumber: index + 1,
        source: RfqItemSource.MATERIAL_REQUISITION,
        requisitionId: mr.id,
        mrNumber: mr.mrNumber,
        requisitionItemId: line.id,
        materialId: line.materialId,
        itemCode: line.materialCode,
        description: line.materialDescription,
        uom: line.uom ?? null,
        mrQuantity: Number(line.requestedQty),
        rfqQuantity: it.rfqQuantity,
      };
    });
  }

  /** The RFQ being edited does not count against the balance — none of its revisions. */
  private async exclusionFor(organizationId: string, rfqId: string): Promise<Exclusion> {
    const rfq = await this.rfqRepo.findOne({ where: { id: rfqId, organizationId }, select: { id: true, masterId: true } });
    return { rfqId, masterId: rfq?.masterId ?? null };
  }

  /**
   * The buyer's checklist, validated: at least one item, a label per item, no
   * item twice in a section. Kept items keep their key; new ones get ITEM_<n>.
   */
  static resolveChecklist(
    rows: ReadonlyArray<Pick<RfqChecklistTemplateItemDto, 'section' | 'label'> & { key?: string }>,
  ): Array<{ section: RfqChecklistTemplateItemDto['section']; key: string; label: string }> {
    if (!rows.length) throw new BadRequestException('Keep at least one checklist item');
    const keys = new Set<string>();
    const labels = new Set<string>();
    const out = rows.map((r, i) => {
      const label = (r.label ?? '').trim();
      if (!label) throw new BadRequestException(`Checklist item ${i + 1}: enter the item`);
      const id = `${r.section}|${label.toLowerCase()}`;
      if (labels.has(id)) throw new BadRequestException(`Checklist — "${label}" is listed twice`);
      labels.add(id);
      const key = r.key && /^[A-Z0-9_]{1,50}$/.test(r.key) && !keys.has(r.key) ? r.key : '';
      if (key) keys.add(key);
      return { section: r.section, key, label };
    });
    let n = 1;
    for (const c of out) {
      if (c.key) continue;
      while (keys.has(`ITEM_${n}`)) n++;
      c.key = `ITEM_${n}`;
      keys.add(c.key);
    }
    return out;
  }

  private async writeChecklist(
    manager: EntityManager, rfq: Pick<Rfq, 'id' | 'organizationId'>,
    rows: ReadonlyArray<{ section: RfqChecklistTemplateItemDto['section']; key: string; label: string }>,
  ): Promise<void> {
    for (const [index, c] of rows.entries()) {
      await manager.save(RfqChecklistItem, manager.create(RfqChecklistItem, {
        organizationId: rfq.organizationId, rfqId: rfq.id, section: c.section, key: c.key, label: c.label,
        sequence: index + 1, provided: null, reason: null,
      }));
    }
  }

  private resolveCompliances(rows: RfqComplianceDto[]) {
    return rows.map((r, index) => {
      const requirement = r.requirement?.trim() ?? '';
      if (!requirement) throw new BadRequestException(`Compliance item ${index + 1}: enter the requirement`);
      return { id: r.id, requirement, sourceComplianceId: r.sourceComplianceId ?? null, sequence: index + 1 };
    });
  }

  /** The buyer's package documents (vendor sections are the vendors'). */
  private resolveDocuments(docs: RfqDocumentDto[], requisitions: MaterialRequisition[]) {
    const mrs = new Map(requisitions.map((r) => [r.id, r]));
    return docs.map((d) => {
      if (!BUYER_DOCUMENT_SECTIONS.includes(d.section)) {
        throw new BadRequestException(`Documents of section ${d.section} are added by the vendor`);
      }
      if (d.sourceRequisitionId && !mrs.has(d.sourceRequisitionId)) {
        throw new BadRequestException('A document was picked from a requisition that is not part of this RFQ');
      }
      return { ...d, documentName: d.documentName.trim(), sourceMrNumber: d.sourceRequisitionId ? mrs.get(d.sourceRequisitionId)!.mrNumber : null };
    });
  }

  // ── Writing children ─────────────────────────────────────────────

  private async writeRequisitions(manager: EntityManager, rfq: Rfq, requisitions: MaterialRequisition[]): Promise<void> {
    for (const [index, mr] of requisitions.entries()) {
      await manager.save(RfqRequisition, manager.create(RfqRequisition, {
        organizationId: rfq.organizationId, rfqId: rfq.id, requisitionId: mr.id, mrNumber: mr.mrNumber, sequence: index + 1,
      }));
    }
  }

  /**
   * Uploaded lines: keep the link to their material list file only while that
   * file is on the RFQ, and link each line to the Material Master (adding the
   * material when it is not there yet) — in the save transaction.
   */
  private async linkUploadedLines(
    manager: EntityManager, rfq: Rfq, items: Awaited<ReturnType<RfqService['resolveItems']>>,
    documents: ReadonlyArray<{ section: RfqDocumentSection; documentUrl: string; fileName?: string | null; mimeType?: string | null }>,
    actor: RfqActor,
  ): Promise<void> {
    if (!items.some((i) => i.source === RfqItemSource.FILE_UPLOAD)) return;
    const listDocs = documents.filter((d) => d.section === RfqDocumentSection.MATERIAL_LIST);
    const lists = new Set(listDocs.map((d) => d.documentUrl));
    // A PDF list is not read line by line: its single lump-sum line is not a material.
    const pdfLists = new Set(listDocs
      .filter((d) => /\.pdf$/i.test(d.fileName ?? '') || d.mimeType === 'application/pdf').map((d) => d.documentUrl));
    for (const i of items) {
      if (i.source === RfqItemSource.FILE_UPLOAD && i.materialListUrl && !lists.has(i.materialListUrl)) {
        i.materialListUrl = null;
      }
    }
    if (!this.materialLink) return;
    const added = await this.materialLink.link(manager, rfq.organizationId, items, actor, rfq.rfqNumber, (line) => {
      const url = (line as { materialListUrl?: string | null }).materialListUrl;
      return (!!url && pdfLists.has(url)) || line.description.startsWith(PDF_LUMP_SUM_PREFIX);
    });
    if (added.length) {
      this.logger.log(`RFQ ${rfq.rfqNumber}: ${added.length} material(s) added to the Material Master from the uploaded list by ${actor.email}`, RfqService.name);
    }
  }

  private async writeItems(manager: EntityManager, rfq: Rfq, items: Awaited<ReturnType<RfqService['resolveItems']>>): Promise<void> {
    for (const item of items) {
      await manager.save(RfqItem, manager.create(RfqItem, { ...item, organizationId: rfq.organizationId, rfqId: rfq.id }));
    }
  }

  /**
   * Writes the compliance list in place: rows kept (by id) are updated, so
   * the vendors' answers to them survive; removed rows go (with their answers).
   */
  private async writeCompliances(
    manager: EntityManager, rfq: Rfq, rows: ReturnType<RfqService['resolveCompliances']>,
    requisitions: MaterialRequisition[], existing: RfqCompliance[],
  ): Promise<void> {
    const mrs = new Map(requisitions.map((r) => [r.id, r]));
    const previous = new Map(existing.map((c) => [c.id, c]));
    const keep = new Set(rows.map((r) => r.id).filter((x): x is string => !!x && previous.has(x)));
    const removed = existing.filter((c) => !keep.has(c.id)).map((c) => c.id);
    if (removed.length) await manager.delete(RfqCompliance, { id: In(removed) });
    for (const r of rows) {
      const source = r.sourceComplianceId
        ? await manager.findOne(MaterialRequisitionCompliance, { where: { id: r.sourceComplianceId }, select: { id: true, requisitionId: true } })
        : null;
      const mr = source ? mrs.get(source.requisitionId) : undefined;
      const values = {
        sequence: r.sequence,
        requirement: r.requirement,
        sourceComplianceId: mr ? r.sourceComplianceId : null,
        sourceRequisitionId: mr?.id ?? null,
        sourceMrNumber: mr?.mrNumber ?? null,
      };
      if (r.id && keep.has(r.id)) await manager.update(RfqCompliance, { id: r.id }, values);
      else await manager.save(RfqCompliance, manager.create(RfqCompliance, { ...values, organizationId: rfq.organizationId, rfqId: rfq.id }));
    }
  }

  private async writeDocuments(manager: EntityManager, rfq: Rfq, docs: ReturnType<RfqService['resolveDocuments']>, userEmail: string): Promise<void> {
    for (const d of docs) {
      await manager.save(RfqDocument, manager.create(RfqDocument, {
        organizationId: rfq.organizationId,
        rfqId: rfq.id,
        rfqVendorId: null,
        section: d.section,
        documentName: d.documentName,
        documentUrl: d.documentUrl,
        fileName: d.fileName ?? null,
        mimeType: d.mimeType ?? null,
        fileSizeBytes: d.fileSizeBytes ?? null,
        sourceRequisitionId: d.sourceRequisitionId ?? null,
        sourceDocumentId: d.sourceDocumentId ?? null,
        sourceMrNumber: d.sourceMrNumber,
        vendorDocumentId: null,
        uploadedBy: userEmail,
      }));
    }
  }

  private async writeVendors(manager: EntityManager, rfq: Rfq, vendors: Vendor[]): Promise<void> {
    for (const [index, v] of vendors.entries()) {
      await manager.save(RfqVendor, manager.create(RfqVendor, {
        organizationId: rfq.organizationId, rfqId: rfq.id, vendorId: v.id, sequence: index + 1,
        status: RfqVendorStatus.INVITED, emailStatus: RfqEmailStatus.NOT_SENT, emailTo: v.email ?? null,
      }));
    }
  }

  // ── Helpers ──────────────────────────────────────────────────────

  private async loadOrThrow(organizationId: string, id: string, relations: Record<string, unknown> = {}): Promise<Rfq> {
    const rfq = await this.rfqRepo.findOne({ where: { id, organizationId, isDeleted: false }, relations });
    if (!rfq) throw new NotFoundException('RFQ not found');
    return rfq;
  }

  private async revisionRefs(rfq: Rfq) {
    if (!rfq.masterId) return [{ id: rfq.id, revisionNo: rfq.revisionNo, status: rfq.status, issuedAt: rfq.issuedAt ?? null }];
    const rows = await this.rfqRepo.find({
      where: { masterId: rfq.masterId, isDeleted: false },
      select: { id: true, revisionNo: true, status: true, issuedAt: true },
      order: { revisionNo: 'DESC' },
    });
    return rows.map((r) => ({ id: r.id, revisionNo: r.revisionNo, status: r.status, issuedAt: r.issuedAt ?? null }));
  }

  private async itemCounts(rfqIds: string[]): Promise<Map<string, number>> {
    if (!rfqIds.length) return new Map();
    const rows = await this.itemRepo.createQueryBuilder('i')
      .select('i.rfqId', 'rfqId').addSelect('COUNT(*)', 'n')
      .where('i.rfqId IN (:...ids)', { ids: rfqIds }).groupBy('i.rfqId')
      .getRawMany<{ rfqId: string; n: string }>();
    return new Map(rows.map((r) => [r.rfqId, Number(r.n)]));
  }

  private textColumns(dto: Partial<CreateRfqDto>): Partial<Rfq> {
    const out: Record<string, string | null> = {};
    for (const key of TEXT_FIELDS) {
      const value = (dto as Record<string, string | null | undefined>)[key];
      if (value !== undefined) out[key] = blank(value);
    }
    return out as Partial<Rfq>;
  }

  private async mrShortDescriptions(ids: string[]): Promise<Map<string, string | null>> {
    if (!ids.length) return new Map();
    const rows = await this.mrRepo.find({ where: { id: In([...new Set(ids)]) }, select: { id: true, shortDescription: true } });
    return new Map(rows.map((r) => [r.id, r.shortDescription ?? null]));
  }

  private async record(
    manager: EntityManager, rfq: Rfq, actor: RfqActor, action: WorkflowAction,
    fromStatus: string | null, toStatus: string | null, metadata: Record<string, unknown> | null,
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
      metadata,
    }, manager);
  }

  private rethrow(err: unknown, verb: string): never {
    if ((err as { code?: string })?.code === 'ER_DUP_ENTRY') {
      throw new ConflictException('This RFQ number or revision already exists — reload and try again');
    }
    if (err instanceof BadRequestException || err instanceof ConflictException || err instanceof NotFoundException) throw err;
    this.logger.error(
      `Failed to ${verb} RFQ: ${err instanceof Error ? err.message : String(err)}`,
      err instanceof Error ? err.stack : String(err),
    );
    throw err;
  }
}

/** The RFQ (all its revisions) left out of the "already quoted" quantities. */
interface Exclusion {
  rfqId: string;
  masterId: string | null;
}

/** Re-exported for the list's typing. */
export type { RfqListItemDto };
