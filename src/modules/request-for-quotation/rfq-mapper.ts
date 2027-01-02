import { VendorAddress } from '../vendor/entities/vendor-address.entity';
import { Rfq } from './entities/rfq.entity';
import { RfqDocument } from './entities/rfq-document.entity';
import { RfqItem } from './entities/rfq-item.entity';
import { RfqVendor } from './entities/rfq-vendor.entity';
import { PRICE_FREE_TYPES, RFQ_DEFAULT_CHECKLIST, bidTypesFor, RfqBidStatus, RfqChecklistSection, RfqDocumentSection, RfqItemSource, RfqVendorStatus } from './enums/rfq.enums';
import {
  RfqAcknowledgementResponseDto, RfqDocumentResponseDto, RfqListItemDto, RfqPermissionsDto, RfqResponseDto,
  RfqRevisionRefDto, RfqVendorEntryDto, RfqVendorResponseDetailDto,
} from './dto/rfq-response.dto';
import { WorkflowEventResponseDto } from '../workflow-tracking/dto/workflow-event-response.dto';

export const round = (v: number, places = 4): number => Math.round(v * 10 ** places) / 10 ** places;
const day = (v: unknown): string | null => (v ? String(v).slice(0, 10) : null);

/** "Plot 12, Jebel Ali, Dubai, UAE" — the primary (else first active) address. */
export function addressOf(addresses: VendorAddress[] | undefined): string | null {
  const list = (addresses ?? []).filter((a) => a.isActive !== false && !(a as { isDeleted?: boolean }).isDeleted);
  const a = list.find((x) => x.isPrimary) ?? list[0];
  if (!a) return null;
  return [a.addressLine1, a.addressLine2, a.city, a.state, a.postalCode, a.country].filter(Boolean).join(', ') || null;
}

export function toDocument(d: RfqDocument): RfqDocumentResponseDto {
  return {
    id: d.id, section: d.section, documentName: d.documentName, documentUrl: d.documentUrl, fileName: d.fileName ?? null,
    mimeType: d.mimeType ?? null, fileSizeBytes: d.fileSizeBytes != null ? Number(d.fileSizeBytes) : null,
    sourceRequisitionId: d.sourceRequisitionId ?? null, sourceDocumentId: d.sourceDocumentId ?? null,
    sourceMrNumber: d.sourceMrNumber ?? null, vendorDocumentId: d.vendorDocumentId ?? null,
    rfqVendorId: d.rfqVendorId ?? null, shortDescription: d.shortDescription ?? null, uploadedBy: d.uploadedBy ?? null, uploadedAt: d.uploadedAt,
  };
}

/** Totals of one vendor's response: No Bid lines are left out. */
export function vendorTotals(v: RfqVendor): Pick<RfqVendorEntryDto, 'quotedTotal' | 'quotedTotalUsd' | 'bidCount' | 'notToBidCount'> {
  const quotes = v.quotes ?? [];
  const bids = quotes.filter((q) => q.bidStatus === RfqBidStatus.BID);
  // Optional charges stand alone: never part of the quotation total.
  const charges = (v.otherCharges ?? []).filter((c) => !c.isOptional);
  const priced = bids.filter((q) => q.totalPrice != null);
  const usd = bids.filter((q) => q.totalPriceUsd != null);
  return {
    quotedTotal: priced.length || charges.length
      ? round(priced.reduce((s, q) => s + (q.totalPrice ?? 0), 0) + charges.reduce((s, c) => s + Number(c.amount), 0))
      : null,
    quotedTotalUsd: usd.length ? round(usd.reduce((s, q) => s + (q.totalPriceUsd ?? 0), 0)) : null,
    bidCount: bids.length,
    notToBidCount: quotes.filter((q) => q.bidStatus === RfqBidStatus.NOT_TO_BID).length,
  };
}

export function toVendorEntry(v: RfqVendor): RfqVendorEntryDto {
  return {
    id: v.id,
    vendorId: v.vendorId,
    vendorCode: v.vendor?.code ?? null,
    vendorName: v.vendor?.vendorName ?? 'Vendor',
    vendorEmail: v.vendor?.email ?? null,
    vendorAddress: addressOf(v.vendor?.addresses),
    sequence: v.sequence,
    status: v.status,
    emailStatus: v.emailStatus,
    emailTo: v.emailTo ?? null,
    emailAttempts: v.emailAttempts ?? 0,
    emailSentAt: v.emailSentAt ?? null,
    emailError: v.emailError ?? null,
    acknowledgedAt: v.acknowledgedAt ?? null,
    respondedAt: v.respondedAt ?? null,
    quotationReference: v.quotationReference ?? null,
    quotedCurrency: v.quotedCurrency ?? null,
    ...vendorTotals(v),
  };
}

export function toAcknowledgement(v: RfqVendor, docs: RfqDocument[]): RfqAcknowledgementResponseDto | null {
  if (!v.acknowledgedAt) return null;
  return {
    participate: !!v.participate,
    willSubmitQuotation: !!v.willSubmitQuotation,
    vendorName: v.ackVendorName ?? v.vendor?.vendorName ?? '',
    contactPerson: v.ackContactPerson ?? '',
    email: v.ackEmail ?? '',
    phone: v.ackPhone ?? null,
    acknowledgedBy: v.acknowledgedBy ?? '',
    acknowledgedAt: v.acknowledgedAt,
    documents: docs.filter((d) => d.rfqVendorId === v.id && d.section === RfqDocumentSection.ACKNOWLEDGEMENT).map(toDocument),
  };
}

const chargesOf = (v: RfqVendor, optional: boolean) => (v.otherCharges ?? [])
  .filter((c) => !!c.isOptional === optional)
  .slice().sort((a, b) => a.sequence - b.sequence)
  .map((c) => ({ id: c.id, sequence: c.sequence, title: c.title, description: c.description ?? null, amount: Number(c.amount) }));

/** The optional charges added up (null when there are none) — shown on their own, never in the quotation total. */
export function optionalTotal(v: RfqVendor): number | null {
  const list = (v.otherCharges ?? []).filter((c) => c.isOptional);
  return list.length ? round(list.reduce((s, c) => s + Number(c.amount), 0)) : null;
}

/** One vendor's full response. `items` orders the quotes like the price schedule. */
export function toResponseDetail(v: RfqVendor, items: RfqItem[], docs: RfqDocument[]): RfqVendorResponseDetailDto {
  const byItem = new Map((v.quotes ?? []).map((q) => [q.rfqItemId, q]));
  return {
    ...toVendorEntry(v),
    acknowledgement: toAcknowledgement(v, docs),
    quotes: items.map((i) => {
      const q = byItem.get(i.id);
      return {
        rfqItemId: i.id,
        bidStatus: q?.bidStatus ?? null,
        unitPrice: q?.unitPrice ?? null,
        totalPrice: q?.totalPrice ?? null,
        exchangeRate: q?.exchangeRate ?? null,
        totalPriceUsd: q?.totalPriceUsd ?? null,
        deliveryDuration: q?.deliveryDuration ?? null,
        remarks: q?.remarks ?? null,
      };
    }),
    otherCharges: chargesOf(v, false),
    optionalCharges: chargesOf(v, true),
    optionalChargesTotal: optionalTotal(v),
    checklist: (v.checklist ?? []).slice().sort((a, b) => a.sequence - b.sequence).map((c) => ({
      id: c.id, section: c.section, key: c.key, label: c.label, sequence: c.sequence,
      provided: c.provided ?? null, reason: c.reason ?? null,
    })),
    complianceAnswers: (v.complianceAnswers ?? []).map((a) => ({
      rfqComplianceId: a.rfqComplianceId, vendorResponse: a.vendorResponse ?? null, compliant: a.compliant ?? null,
      remarks: a.remarks ?? null,
    })),
    deviations: (v.deviations ?? []).slice()
      .sort((a, b) => a.category.localeCompare(b.category) || a.sequence - b.sequence)
      .map((d) => ({
        id: d.id, category: d.category, sequence: d.sequence, sourceDeviationId: d.sourceDeviationId ?? null,
        clauseNo: d.clauseNo, rfqRequirement: d.rfqRequirement, vendorDeviation: !!d.vendorDeviation,
        justification: d.justification ?? null,
      })),
    qualificationDocuments: docs
      .filter((d) => d.rfqVendorId === v.id && d.section === RfqDocumentSection.VENDOR_QUALIFICATION)
      .sort((a, b) => +new Date(a.uploadedAt) - +new Date(b.uploadedAt))
      .map(toDocument),
    commercialTerms: v.commercialTerms ?? null,
    additionalTerms: v.additionalTerms ?? [],
    technicalDocuments: docs
      .filter((d) => d.rfqVendorId === v.id && d.section === RfqDocumentSection.VENDOR_TECHNICAL)
      .sort((a, b) => +new Date(a.uploadedAt) - +new Date(b.uploadedAt))
      .map(toDocument),
  };
}

export function toListItem(
  r: Rfq, itemCount: number, shortDescriptions: Map<string, string | null>,
  extra: { revisionCount?: number; myStatus?: RfqVendorStatus | null; myRfqVendorId?: string | null } = {},
): RfqListItemDto {
  const vendors = r.vendors ?? [];
  return {
    id: r.id,
    masterId: r.masterId ?? null,
    code: r.code,
    rfqNumber: r.rfqNumber,
    revisionNo: r.revisionNo,
    isLatestRevision: r.isLatestRevision !== false,
    revisionCount: extra.revisionCount ?? r.revisionNo + 1,
    issueDate: day(r.issueDate),
    issuedAt: r.issuedAt ?? null,
    status: r.status,
    projectId: r.projectId,
    projectCode: r.project?.code ?? null,
    projectName: r.project?.projectName ?? null,
    clientId: r.clientId ?? null,
    clientName: r.client?.clientName ?? null,
    subject: r.subject ?? null,
    bidClosingDate: day(r.bidClosingDate),
    sealedBid: !!r.sealedBid,
    ndaScope: r.ndaScope ?? null,
    pricesRequested: !(r.ndaScope && PRICE_FREE_TYPES.includes(r.ndaScope)),
    bidParts: bidTypesFor(r.ndaScope),
    materialSource: r.materialSource ?? RfqItemSource.MATERIAL_REQUISITION,
    requisitions: (r.requisitions ?? []).slice().sort((a, b) => a.sequence - b.sequence).map((q) => ({
      requisitionId: q.requisitionId, mrNumber: q.mrNumber, shortDescription: shortDescriptions.get(q.requisitionId) ?? null,
    })),
    itemCount,
    vendorCount: vendors.length,
    // Buyer list only (a vendor's list carries its own row, without the vendor loaded).
    vendorNames: vendors.map((v) => v.vendor?.vendorName).filter((n): n is string => !!n),
    respondedCount: vendors.filter((v) => v.status === RfqVendorStatus.RESPONDED).length,
    myStatus: extra.myStatus ?? null,
    myRfqVendorId: extra.myRfqVendorId ?? null,
    trackingId: r.trackingId ?? null,
    createdBy: r.createdBy ?? null,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

/**
 * The whole revision for one viewer. `visibleVendors` are the vendor rows the
 * viewer may see (a vendor: only its own) — with their response children loaded.
 */
export function toResponse(
  r: Rfq,
  ctx: {
    visibleVendors: RfqVendor[];
    shortDescriptions: Map<string, string | null>;
    revisions: RfqRevisionRefDto[];
    latestRevisionId: string | null;
    latestRevisionNo: number;
    history: WorkflowEventResponseDto[];
    permissions: RfqPermissionsDto | null;
  },
): RfqResponseDto {
  const items = (r.items ?? []).slice().sort((a, b) => a.lineNumber - b.lineNumber);
  const docs = r.documents ?? [];
  const vendors = ctx.visibleVendors.slice().sort((a, b) => a.sequence - b.sequence);
  const base = toListItem({ ...r, vendors } as Rfq, items.length, ctx.shortDescriptions, { revisionCount: ctx.revisions.length || undefined });
  return {
    ...base,
    latestRevisionId: ctx.latestRevisionId,
    latestRevisionNo: ctx.latestRevisionNo,
    previousRevisionId: r.previousRevisionId ?? null,
    supersededAt: r.supersededAt ?? null,
    revisions: ctx.revisions,
    contactName: r.contactName ?? null,
    contactEmail: r.contactEmail ?? null,
    contactPhone: r.contactPhone ?? null,
    content: r.content ?? null,
    instructionsToBidders: r.instructionsToBidders ?? null,
    scopeDescription: r.scopeDescription ?? null,
    scopeQuantityNotes: r.scopeQuantityNotes ?? null,
    deliveryLocation: r.deliveryLocation ?? null,
    deliverySchedule: r.deliverySchedule ?? null,
    materialGradeStandards: r.materialGradeStandards ?? null,
    designConditions: r.designConditions ?? null,
    dimensionalRequirements: r.dimensionalRequirements ?? null,
    applicableCodes: r.applicableCodes ?? null,
    qualityRequirements: r.qualityRequirements ?? null,
    regulatoryCompliance: r.regulatoryCompliance ?? null,
    inspectionTesting: r.inspectionTesting ?? null,
    documentationRequirements: r.documentationRequirements ?? null,
    pricingFormat: r.pricingFormat ?? null,
    incoterms: r.incoterms ?? null,
    paymentTerms: r.paymentTerms ?? null,
    taxesDuties: r.taxesDuties ?? null,
    warranty: r.warranty ?? null,
    liquidatedDamages: r.liquidatedDamages ?? null,
    performanceGuarantee: r.performanceGuarantee ?? null,
    insuranceRequirements: r.insuranceRequirements ?? null,
    packingMarking: r.packingMarking ?? null,
    commercialDocumentation: r.commercialDocumentation ?? null,
    additionalQualificationRequirements: r.additionalQualificationRequirements ?? null,
    issuedBy: r.issuedBy ?? null,
    items: items.map((i) => ({
      id: i.id, lineNumber: i.lineNumber, source: i.source ?? RfqItemSource.MATERIAL_REQUISITION,
      requisitionId: i.requisitionId ?? null, mrNumber: i.mrNumber ?? null,
      requisitionItemId: i.requisitionItemId ?? null, materialId: i.materialId, itemCode: i.itemCode, description: i.description,
      uom: i.uom ?? null, mrQuantity: i.mrQuantity ?? null, rfqQuantity: i.rfqQuantity, materialListUrl: i.materialListUrl ?? null,
    })),
    documents: docs.filter((d) => !d.rfqVendorId && d.section !== RfqDocumentSection.VENDOR_QUALIFICATION
      && d.section !== RfqDocumentSection.ACKNOWLEDGEMENT && d.section !== RfqDocumentSection.VENDOR_TECHNICAL)
      .sort((a, b) => +new Date(a.uploadedAt) - +new Date(b.uploadedAt)).map(toDocument),
    compliances: (r.compliances ?? []).slice().sort((a, b) => a.sequence - b.sequence).map((c) => ({
      id: c.id, sequence: c.sequence, sourceComplianceId: c.sourceComplianceId ?? null,
      sourceRequisitionId: c.sourceRequisitionId ?? null, sourceMrNumber: c.sourceMrNumber ?? null, requirement: c.requirement,
    })),
    checklistItems: checklistTemplate(r).map((c, i) => ({ id: c.id ?? '', section: c.section, key: c.key, label: c.label, sequence: i + 1 })),
    vendors: vendors.map(toVendorEntry),
    responses: vendors.map((v) => toResponseDetail(v, items, docs)),
    history: ctx.history,
    permissions: ctx.permissions,
    updatedBy: r.updatedBy ?? null,
  };
}

/**
 * The RFQ's bid checklist in order: the items the buyer kept and added, or —
 * for an RFQ that never stored its own (created before checklists could be
 * edited) — the default checklist.
 */
export function checklistTemplate(
  r: Pick<Rfq, 'checklist'>,
): Array<{ id?: string; section: RfqChecklistSection; key: string; label: string }> {
  const own = (r.checklist ?? []).slice().sort((a, b) => a.sequence - b.sequence);
  return own.length
    ? own.map((c) => ({ id: c.id, section: c.section, key: c.key, label: c.label }))
    : RFQ_DEFAULT_CHECKLIST.map((c) => ({ ...c }));
}
