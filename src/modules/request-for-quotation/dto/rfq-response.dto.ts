import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  RfqBidStatus, RfqBidType, RfqChecklistSection, RfqDeviationCategory, RfqDocumentSection, RfqEmailStatus, RfqItemSource, RfqNdaScope, RfqStatus,
  RfqVendorStatus,
} from '../enums/rfq.enums';
import { WorkflowEventResponseDto } from '../../workflow-tracking/dto/workflow-event-response.dto';

export class RfqRequisitionRefDto {
  @ApiProperty() requisitionId: string;
  @ApiProperty() mrNumber: string;
  @ApiPropertyOptional() shortDescription: string | null;
}

/** A price-schedule line as the buyer wrote it (the vendors' prices are in `responses`). */
export class RfqItemResponseDto {
  @ApiProperty() id: string;
  @ApiProperty() lineNumber: number;
  @ApiProperty({ enum: RfqItemSource, description: 'Material Requisition line or Material Master pick' }) source: RfqItemSource;
  @ApiPropertyOptional({ description: 'Null for a Material Master line' }) requisitionId: string | null;
  @ApiPropertyOptional() mrNumber: string | null;
  @ApiPropertyOptional() requisitionItemId: string | null;
  @ApiPropertyOptional({ description: 'The Material Master material (uploaded lines are linked when the RFQ is saved)' }) materialId: string | null;
  @ApiPropertyOptional({ description: 'Uploaded line: the material list file (document URL) it was read from' }) materialListUrl: string | null;
  @ApiProperty() itemCode: string;
  @ApiProperty() description: string;
  @ApiPropertyOptional() uom: string | null;
  @ApiPropertyOptional({ description: "The requisition line's quantity (null for a Material Master line)" }) mrQuantity: number | null;
  @ApiProperty() rfqQuantity: number;
}

export class RfqDocumentResponseDto {
  @ApiProperty() id: string;
  @ApiProperty({ enum: RfqDocumentSection }) section: RfqDocumentSection;
  @ApiProperty() documentName: string;
  @ApiProperty() documentUrl: string;
  @ApiPropertyOptional() fileName: string | null;
  @ApiPropertyOptional() mimeType: string | null;
  @ApiPropertyOptional() fileSizeBytes: number | null;
  @ApiPropertyOptional() sourceRequisitionId: string | null;
  @ApiPropertyOptional() sourceDocumentId: string | null;
  @ApiPropertyOptional() sourceMrNumber: string | null;
  @ApiPropertyOptional() vendorDocumentId: string | null;
  @ApiPropertyOptional() rfqVendorId: string | null;
  @ApiPropertyOptional() uploadedBy: string | null;
  @ApiPropertyOptional({ nullable: true }) shortDescription?: string | null;
  @ApiProperty() uploadedAt: Date;
}

/** A compliance requirement of the revision (the vendors' answers are in `responses`). */
export class RfqComplianceResponseDto {
  @ApiProperty() id: string;
  @ApiProperty() sequence: number;
  @ApiPropertyOptional() sourceComplianceId: string | null;
  @ApiPropertyOptional() sourceRequisitionId: string | null;
  @ApiPropertyOptional() sourceMrNumber: string | null;
  @ApiProperty() requirement: string;
}

// ── One vendor's response ────────────────────────────────────────────

export class RfqItemQuoteDto {
  @ApiProperty({ description: 'The price-schedule line' }) rfqItemId: string;
  @ApiPropertyOptional({ enum: RfqBidStatus, nullable: true }) bidStatus: RfqBidStatus | null;
  @ApiPropertyOptional() unitPrice: number | null;
  @ApiPropertyOptional() totalPrice: number | null;
  @ApiPropertyOptional() exchangeRate: number | null;
  @ApiPropertyOptional() totalPriceUsd: number | null;
  @ApiPropertyOptional() deliveryDuration: string | null;
  @ApiPropertyOptional() remarks: string | null;
}

export class RfqOtherChargeResponseDto {
  @ApiProperty() id: string;
  @ApiProperty() sequence: number;
  @ApiProperty() title: string;
  @ApiPropertyOptional({ description: 'Optional description of the charge' }) description: string | null;
  @ApiProperty() amount: number;
}

/** An item of the RFQ's bid checklist (no answers — those are per vendor). */
export class RfqChecklistTemplateItemResponseDto {
  @ApiProperty({ description: 'Empty for the default checklist of an RFQ that never stored its own' }) id: string;
  @ApiProperty({ enum: RfqChecklistSection }) section: RfqChecklistSection;
  @ApiProperty() key: string;
  @ApiProperty() label: string;
  @ApiProperty() sequence: number;
}

export class RfqChecklistItemResponseDto {
  @ApiProperty() id: string;
  @ApiProperty({ enum: RfqChecklistSection }) section: RfqChecklistSection;
  @ApiProperty() key: string;
  @ApiProperty() label: string;
  @ApiProperty() sequence: number;
  @ApiPropertyOptional() provided: boolean | null;
  @ApiPropertyOptional() reason: string | null;
}

export class RfqComplianceAnswerResponseDto {
  @ApiProperty({ description: 'The compliance requirement' }) rfqComplianceId: string;
  @ApiPropertyOptional() vendorResponse: string | null;
  @ApiPropertyOptional() compliant: boolean | null;
  @ApiPropertyOptional() remarks: string | null;
}

export class RfqDeviationResponseDto {
  @ApiProperty() id: string;
  @ApiProperty({ enum: RfqDeviationCategory }) category: RfqDeviationCategory;
  @ApiProperty() sequence: number;
  @ApiPropertyOptional() sourceDeviationId: string | null;
  @ApiProperty() clauseNo: string;
  @ApiProperty() rfqRequirement: string;
  @ApiProperty() vendorDeviation: boolean;
  @ApiPropertyOptional() justification: string | null;
}

/** The vendor's RFQ Acknowledgement Form, as submitted. */
export class RfqAcknowledgementResponseDto {
  @ApiProperty() participate: boolean;
  @ApiProperty() willSubmitQuotation: boolean;
  @ApiProperty() vendorName: string;
  @ApiProperty() contactPerson: string;
  @ApiProperty() email: string;
  @ApiPropertyOptional() phone: string | null;
  @ApiProperty() acknowledgedBy: string;
  @ApiProperty() acknowledgedAt: Date;
  @ApiProperty({ type: [RfqDocumentResponseDto] }) documents: RfqDocumentResponseDto[];
}

/** One vendor invited to the revision: status, email delivery, acknowledgement and totals. */
export class RfqVendorEntryDto {
  @ApiProperty({ description: 'The rfq_vendors row' }) id: string;
  @ApiProperty() vendorId: string;
  @ApiPropertyOptional() vendorCode: string | null;
  @ApiProperty() vendorName: string;
  @ApiPropertyOptional() vendorEmail: string | null;
  @ApiPropertyOptional() vendorAddress: string | null;
  @ApiProperty() sequence: number;
  @ApiProperty({ enum: RfqVendorStatus }) status: RfqVendorStatus;
  @ApiProperty({ enum: RfqEmailStatus }) emailStatus: RfqEmailStatus;
  @ApiPropertyOptional() emailTo: string | null;
  @ApiProperty() emailAttempts: number;
  @ApiPropertyOptional() emailSentAt: Date | null;
  @ApiPropertyOptional() emailError: string | null;
  @ApiPropertyOptional() acknowledgedAt: Date | null;
  @ApiPropertyOptional() respondedAt: Date | null;
  @ApiPropertyOptional({ description: 'The vendor\'s own quotation reference' }) quotationReference: string | null;
  @ApiPropertyOptional() quotedCurrency: string | null;
  @ApiPropertyOptional({ description: 'Bid lines plus other charges (optional charges excluded), in the quoted currency' }) quotedTotal: number | null;
  @ApiPropertyOptional({ description: 'Bid lines in USD' }) quotedTotalUsd: number | null;
  @ApiProperty({ description: 'Lines the vendor bids for' }) bidCount: number;
  @ApiProperty({ description: 'Lines marked No Bid' }) notToBidCount: number;
}

/** One vendor's full response (the buyer sees every vendor's; a vendor only its own). */
export class RfqVendorResponseDetailDto extends RfqVendorEntryDto {
  @ApiPropertyOptional({ type: RfqAcknowledgementResponseDto, nullable: true }) acknowledgement: RfqAcknowledgementResponseDto | null;
  @ApiProperty({ type: [RfqItemQuoteDto] }) quotes: RfqItemQuoteDto[];
  @ApiProperty({ type: [RfqOtherChargeResponseDto] }) otherCharges: RfqOtherChargeResponseDto[];
  @ApiProperty({ type: [RfqOtherChargeResponseDto], description: 'Optional charges — quoted on their own, not in the quotation total' })
  optionalCharges: RfqOtherChargeResponseDto[];
  @ApiPropertyOptional({ description: 'The optional charges added up (not in quotedTotal)' }) optionalChargesTotal: number | null;
  @ApiProperty({ type: [RfqChecklistItemResponseDto] }) checklist: RfqChecklistItemResponseDto[];
  @ApiProperty({ type: [RfqComplianceAnswerResponseDto] }) complianceAnswers: RfqComplianceAnswerResponseDto[];
  @ApiProperty({ type: [RfqDeviationResponseDto] }) deviations: RfqDeviationResponseDto[];
  @ApiProperty({ type: [RfqDocumentResponseDto], description: 'Vendor Documents the vendor submitted (section VENDOR_QUALIFICATION), each with its own title' })
  qualificationDocuments: RfqDocumentResponseDto[];
  @ApiPropertyOptional({ type: Object, nullable: true, description: 'Commercial Terms the vendor entered; null while a sealed bid is unopened' })
  commercialTerms: Record<string, string | null> | null;
  @ApiProperty({ type: Object, isArray: true, description: 'Additional Terms ({ label, terms }) in order; empty while a sealed bid is unopened' })
  additionalTerms: Array<{ label: string; terms: string }>;
  @ApiProperty({ type: [RfqDocumentResponseDto], description: 'Vendor Technical Documents (section VENDOR_TECHNICAL)' })
  technicalDocuments: RfqDocumentResponseDto[];
}

/** What the signed-in user may do on this revision right now. */
export class RfqPermissionsDto {
  @ApiProperty({ enum: ['BUYER', 'VENDOR', 'READER'] }) viewer: 'BUYER' | 'VENDOR' | 'READER';
  @ApiProperty({ description: 'The buyer tabs (letter … price schedule, vendors) — the latest revision while a draft' }) canEditBuyer: boolean;
  @ApiProperty({ description: 'The compliance requirements' }) canEditCompliance: boolean;
  @ApiProperty({ description: 'Extend the bid closing date (issued, latest, bids not opened)' }) canExtendClosing: boolean;
  @ApiProperty({ description: "The vendor's own quotation" }) canEditVendor: boolean;
  @ApiPropertyOptional({ nullable: true, description: 'Why the vendor can no longer submit or change its quotation (bid closing / bid opening)' })
  quotationLock?: string | null;
  @ApiProperty({ description: 'The vendor can submit the RFQ Acknowledgement Form' }) canAcknowledge: boolean;
  @ApiProperty() canIssue: boolean;
  @ApiProperty({ description: 'New Version — the latest revision, once issued' }) canCreateRevision: boolean;
  @ApiProperty({ description: 'Share a vendor response with material requisition users' }) canShare: boolean;
  @ApiProperty({ description: 'Resend the RFQ email to a vendor' }) canResendEmail: boolean;
  @ApiProperty({ enum: RfqStatus, isArray: true }) allowedStatuses: RfqStatus[];
  @ApiProperty() canDelete: boolean;
  @ApiProperty({ description: 'The signed-in user — documents they uploaded are theirs to change' }) viewerEmail: string;
  @ApiPropertyOptional({ description: "The vendor's own rfq_vendors row (vendor viewer)" }) rfqVendorId: string | null;
}

export class RfqListItemDto {
  @ApiProperty() id: string;
  @ApiPropertyOptional() masterId: string | null;
  @ApiProperty() code: string;
  @ApiProperty() rfqNumber: string;
  @ApiProperty() revisionNo: number;
  @ApiProperty() isLatestRevision: boolean;
  @ApiProperty({ description: 'Revisions of this RFQ (latest revision rows)' }) revisionCount: number;
  @ApiPropertyOptional() issueDate: string | null;
  @ApiPropertyOptional() issuedAt: Date | null;
  @ApiProperty({ enum: RfqStatus }) status: RfqStatus;
  @ApiProperty() projectId: string;
  @ApiPropertyOptional() projectCode: string | null;
  @ApiPropertyOptional() projectName: string | null;
  @ApiPropertyOptional() clientId: string | null;
  @ApiPropertyOptional() clientName: string | null;
  @ApiPropertyOptional() subject: string | null;
  @ApiPropertyOptional() bidClosingDate: string | null;
  @ApiPropertyOptional({ description: 'Company users only — null for a vendor account' }) sealedBid: boolean | null;
  @ApiPropertyOptional({ enum: RfqNdaScope, description: 'RFQ Type — company users only, null for a vendor account' }) ndaScope: RfqNdaScope | null;
  @ApiProperty({ description: 'Whether the vendor quotes prices (false for a Technical RFQ) — what a vendor gets instead of the RFQ Type' }) pricesRequested: boolean;
  @ApiProperty({ enum: RfqBidType, isArray: true, description: 'The bids the vendor submits: Technical and Commercial for a two-part RFQ, otherwise one' }) bidParts: RfqBidType[];
  @ApiProperty({ enum: RfqItemSource, description: 'Where the price-schedule materials come from' }) materialSource: RfqItemSource;
  @ApiProperty({ type: [RfqRequisitionRefDto] }) requisitions: RfqRequisitionRefDto[];
  @ApiProperty() itemCount: number;
  @ApiProperty() vendorCount: number;
  @ApiProperty({ type: [String], description: "Names of the invited vendors (buyer list)" }) vendorNames: string[];
  @ApiProperty({ description: 'Vendors that submitted their response' }) respondedCount: number;
  @ApiPropertyOptional({ enum: RfqVendorStatus, description: "Vendor list: the signed-in vendor's own status" }) myStatus: RfqVendorStatus | null;
  @ApiPropertyOptional({ description: "Vendor list: the signed-in vendor's rfq_vendors row" }) myRfqVendorId: string | null;
  @ApiPropertyOptional() trackingId: string | null;
  @ApiPropertyOptional() createdBy: string | null;
  @ApiProperty() createdAt: Date;
  @ApiProperty() updatedAt: Date;
}

export class RfqRevisionRefDto {
  @ApiProperty() id: string;
  @ApiProperty() revisionNo: number;
  @ApiProperty({ enum: RfqStatus }) status: RfqStatus;
  @ApiPropertyOptional() issuedAt: Date | null;
}

export class RfqResponseDto extends RfqListItemDto {
  @ApiPropertyOptional() latestRevisionId: string | null;
  @ApiProperty() latestRevisionNo: number;
  @ApiPropertyOptional({ description: 'Sealed bid not opened yet: vendor prices are withheld from company users' }) bidsSealed?: boolean;
  @ApiPropertyOptional({ type: [String], description: 'Vendors (rfq_vendors ids) whose prices are withheld: every vendor while sealed; after the opening, the ones it left out' })
  sealedVendorIds?: string[];
  @ApiPropertyOptional() previousRevisionId: string | null;
  @ApiPropertyOptional() supersededAt: Date | null;
  @ApiProperty({ type: [RfqRevisionRefDto], description: 'Every revision of this RFQ, newest first (buyer and readers)' })
  revisions: RfqRevisionRefDto[];
  @ApiPropertyOptional() contactName: string | null;
  @ApiPropertyOptional() contactEmail: string | null;
  @ApiPropertyOptional() contactPhone: string | null;
  @ApiPropertyOptional() content: string | null;
  @ApiPropertyOptional() instructionsToBidders: string | null;
  @ApiPropertyOptional() scopeDescription: string | null;
  @ApiPropertyOptional() scopeQuantityNotes: string | null;
  @ApiPropertyOptional() deliveryLocation: string | null;
  @ApiPropertyOptional() deliverySchedule: string | null;
  @ApiPropertyOptional() materialGradeStandards: string | null;
  @ApiPropertyOptional() designConditions: string | null;
  @ApiPropertyOptional() dimensionalRequirements: string | null;
  @ApiPropertyOptional() applicableCodes: string | null;
  @ApiPropertyOptional() qualityRequirements: string | null;
  @ApiPropertyOptional() regulatoryCompliance: string | null;
  @ApiPropertyOptional() inspectionTesting: string | null;
  @ApiPropertyOptional() documentationRequirements: string | null;
  @ApiPropertyOptional() pricingFormat: string | null;
  @ApiPropertyOptional() incoterms: string | null;
  @ApiPropertyOptional() paymentTerms: string | null;
  @ApiPropertyOptional() taxesDuties: string | null;
  @ApiPropertyOptional() warranty: string | null;
  @ApiPropertyOptional() liquidatedDamages: string | null;
  @ApiPropertyOptional() performanceGuarantee: string | null;
  @ApiPropertyOptional() insuranceRequirements: string | null;
  @ApiPropertyOptional() packingMarking: string | null;
  @ApiPropertyOptional() commercialDocumentation: string | null;
  @ApiPropertyOptional() additionalQualificationRequirements: string | null;
  @ApiPropertyOptional() issuedBy: string | null;
  @ApiProperty({ type: [RfqItemResponseDto] }) items: RfqItemResponseDto[];
  @ApiProperty({ type: [RfqDocumentResponseDto], description: "The buyer's package documents" }) documents: RfqDocumentResponseDto[];
  @ApiProperty({ type: [RfqComplianceResponseDto] }) compliances: RfqComplianceResponseDto[];
  @ApiProperty({ type: [RfqChecklistTemplateItemResponseDto], description: "The RFQ's bid checklist (the buyer edits it until issue)" })
  checklistItems: RfqChecklistTemplateItemResponseDto[];
  @ApiProperty({ type: [RfqVendorEntryDto], description: 'The vendors (a vendor sees only itself)' }) vendors: RfqVendorEntryDto[];
  @ApiProperty({ type: [RfqVendorResponseDetailDto], description: "Vendor responses (a vendor sees only its own)" })
  responses: RfqVendorResponseDetailDto[];
  @ApiProperty({ type: [WorkflowEventResponseDto] }) history: WorkflowEventResponseDto[];
  @ApiPropertyOptional({ type: RfqPermissionsDto }) permissions: RfqPermissionsDto | null;
  @ApiPropertyOptional() updatedBy: string | null;
}

export class RfqListResponseDto {
  @ApiProperty({ type: [RfqListItemDto] }) items: RfqListItemDto[];
  @ApiProperty() total: number;
  @ApiProperty() page: number;
  @ApiProperty() limit: number;
  @ApiProperty() totalPages: number;
  @ApiPropertyOptional({ type: () => [RfqGroupSummaryDto], description: 'With groupBy: the totals of each group (across every page)' })
  groups?: RfqGroupSummaryDto[];
}

export class RfqGroupSummaryDto {
  @ApiPropertyOptional({ nullable: true, description: 'The project id' }) key: string | null;
  @ApiProperty() total: number;
  @ApiProperty({ description: 'Still open: draft or issued' }) open: number;
}

/** An RFQ and all its revisions (Revision History). */
export class RfqRevisionHistoryDto {
  @ApiProperty() masterId: string;
  @ApiProperty() rfqNumber: string;
  @ApiProperty() code: string;
  @ApiProperty() latestRevisionId: string;
  @ApiProperty() latestRevisionNo: number;
  @ApiProperty({ type: [RfqListItemDto], description: 'Newest first' }) revisions: RfqListItemDto[];
  @ApiProperty({ description: 'New Version is possible on the latest revision' }) canCreateRevision: boolean;
}

/** A user a vendor response can be shared with. */
export class RfqShareRecipientOptionDto {
  @ApiProperty() userId: string;
  @ApiProperty() name: string;
  @ApiProperty() email: string;
  @ApiProperty({ type: [String], description: 'How the user relates to the RFQ requisitions, e.g. "Requester · MR 0002"' }) roles: string[];
}

export class RfqShareResultDto {
  @ApiProperty() shareId: string;
  @ApiProperty() includePrices: boolean;
  @ApiProperty({ type: [String] }) sent: string[];
  @ApiProperty({ type: [String] }) failed: string[];
}

// ── Sources for the RFQ editor ───────────────────────────────────────

export class RfqRequisitionOptionDto {
  @ApiProperty() id: string;
  @ApiProperty() mrNumber: string;
  @ApiPropertyOptional() shortDescription: string | null;
  @ApiProperty() projectId: string;
  @ApiPropertyOptional() projectCode: string | null;
  @ApiPropertyOptional() projectName: string | null;
  @ApiPropertyOptional() clientName: string | null;
  @ApiProperty() itemCount: number;
  @ApiProperty() documentCount: number;
  @ApiPropertyOptional() approvedAt: Date | null;
  @ApiProperty({ description: 'Requested quantity over all lines' }) requestedQty: number;
  @ApiProperty({ description: 'Reserved by issued RFQs (In Progress)' }) inProgressQty: number;
  @ApiProperty({ description: 'Quantity still open for a new RFQ (sum of line balances)' }) balanceQty: number;
  @ApiProperty({ description: 'Lines with a balance left' }) openItemCount: number;
  @ApiProperty({ description: 'No line has a balance left — no new RFQ can be raised from it' }) fullyAllocated: boolean;
}

export class RfqSourceItemDto {
  @ApiProperty() requisitionId: string;
  @ApiProperty() mrNumber: string;
  @ApiProperty() requisitionItemId: string;
  @ApiProperty() lineNumber: number;
  @ApiProperty() materialId: string;
  @ApiProperty() itemCode: string;
  @ApiProperty() description: string;
  @ApiPropertyOptional() uom: string | null;
  @ApiProperty() mrQuantity: number;
  @ApiProperty({ description: 'Stock on hand (no inventory module yet: 0)' }) stockOnHand: number;
  @ApiProperty({ description: 'Reserved by other issued RFQs (In Progress)' }) quotedElsewhere: number;
  @ApiProperty({ description: 'On purchase orders (no PO module yet: 0)' }) ordered: number;
  @ApiProperty({ description: 'In other draft RFQs — informational, drafts reserve nothing' }) draftQty: number;
  @ApiProperty({ description: 'Still open for quotation: requested − stock − in progress − ordered' }) balance: number;
}

/** One Material Master row offered for an RFQ price schedule. */
export class RfqMaterialOptionDto {
  @ApiProperty() materialId: string;
  @ApiProperty() code: string;
  @ApiProperty() description: string;
  @ApiPropertyOptional() groupName: string | null;
  @ApiPropertyOptional({ description: 'Material category — shown as Commodity' }) categoryName: string | null;
  @ApiPropertyOptional() uom: string | null;
  @ApiPropertyOptional() manufacturerName: string | null;
  @ApiPropertyOptional() manufacturerPartNumber: string | null;
}

export class RfqMaterialOptionListDto {
  @ApiProperty({ type: [RfqMaterialOptionDto] }) items: RfqMaterialOptionDto[];
  @ApiProperty() total: number;
  @ApiProperty() page: number;
  @ApiProperty() limit: number;
  @ApiProperty() totalPages: number;
}

export class RfqSourceComplianceDto {
  @ApiProperty() id: string;
  @ApiProperty() requisitionId: string;
  @ApiProperty() mrNumber: string;
  @ApiProperty() sequence: number;
  @ApiProperty() requirement: string;
}

export class RfqSourceDeviationDto {
  @ApiProperty() id: string;
  @ApiProperty() requisitionId: string;
  @ApiProperty() mrNumber: string;
  @ApiProperty() clauseNo: string;
  @ApiProperty() rfqRequirement: string;
  @ApiProperty() vendorDeviation: boolean;
  @ApiPropertyOptional() justification: string | null;
}

export class RfqSourceDocumentDto {
  @ApiProperty() id: string;
  @ApiProperty() requisitionId: string;
  @ApiProperty() mrNumber: string;
  @ApiPropertyOptional() shortDescription: string | null;
  @ApiProperty() documentType: string;
  @ApiProperty() documentName: string;
  @ApiProperty() documentUrl: string;
  @ApiPropertyOptional() fileName: string | null;
  @ApiPropertyOptional() mimeType: string | null;
  @ApiPropertyOptional() fileSizeBytes: number | null;
}

/** Everything the RFQ editor brings in from the chosen requisitions. */
export class RfqRequisitionContentDto {
  @ApiProperty({ type: [RfqSourceItemDto] }) items: RfqSourceItemDto[];
  @ApiProperty({ type: [RfqSourceComplianceDto] }) compliances: RfqSourceComplianceDto[];
  @ApiProperty({ type: [RfqSourceDeviationDto] }) deviations: RfqSourceDeviationDto[];
  @ApiProperty({ type: [RfqSourceDocumentDto] }) documents: RfqSourceDocumentDto[];
}

export class RfqVendorOptionDto {
  @ApiProperty() id: string;
  @ApiProperty() code: string;
  @ApiProperty() vendorName: string;
  @ApiPropertyOptional() email: string | null;
  @ApiPropertyOptional() address: string | null;
}

export class RfqVendorDocumentDto {
  @ApiProperty() id: string;
  @ApiProperty() documentType: string;
  @ApiProperty() documentUrl: string;
  @ApiPropertyOptional() fileName: string | null;
  @ApiPropertyOptional() mimeType: string | null;
  @ApiPropertyOptional() fileSizeBytes: number | null;
  @ApiPropertyOptional() expiryDate: Date | null;
}

export class RfqDefaultsDto {
  @ApiProperty() subject: string;
  @ApiProperty() content: string;
  @ApiProperty() instructionsToBidders: string;
  @ApiPropertyOptional() contactName: string | null;
  @ApiPropertyOptional() contactEmail: string | null;
  @ApiPropertyOptional() contactPhone: string | null;
  @ApiProperty({ type: [String] }) otherChargeTypes: string[];
  @ApiProperty({ description: 'The RFQ number a new RFQ will most likely get (shown in the RFQ No. field; not reserved)' }) nextRfqNumber: string;
}

// ── RFQ Acknowledgement Form ─────────────────────────────────────────


/** What the vendor's Acknowledgement Form shows: the RFQ, the form's defaults and any earlier answer. */
export class RfqAcknowledgementFormDto {
  @ApiProperty() rfqId: string;
  @ApiPropertyOptional({ description: "The signed-in vendor's rfq_vendors row" }) rfqVendorId: string | null;
  @ApiPropertyOptional({ enum: RfqVendorStatus }) vendorStatus: RfqVendorStatus | null;
  @ApiPropertyOptional({ enum: RfqNdaScope, description: 'Always null: the RFQ Type is not shown to vendors' }) ndaScope: RfqNdaScope | null;
  @ApiProperty({ description: 'Whether prices are requested (false for a Technical RFQ)' }) pricesRequested: boolean;
  @ApiProperty() rfqNumber: string;
  @ApiProperty() revisionNo: number;
  @ApiPropertyOptional() subject: string | null;
  @ApiProperty({ enum: RfqStatus }) status: RfqStatus;
  @ApiPropertyOptional() issueDate: string | null;
  @ApiPropertyOptional() issuedAt: Date | null;
  @ApiPropertyOptional() bidClosingDate: string | null;
  @ApiPropertyOptional({ description: 'Always null: sealing is not shown to vendors' }) sealedBid: boolean | null;
  @ApiPropertyOptional() projectCode: string | null;
  @ApiPropertyOptional() projectName: string | null;
  @ApiPropertyOptional() clientName: string | null;
  @ApiPropertyOptional() buyerName: string | null;
  @ApiPropertyOptional() buyerEmail: string | null;
  @ApiPropertyOptional() buyerPhone: string | null;
  @ApiPropertyOptional() vendorName: string | null;
  @ApiProperty({ description: 'Whether the signed-in vendor can submit the form now (the RFQ is issued and not yet acknowledged)' })
  canAcknowledge: boolean;
  @ApiProperty({ description: 'Prefilled from the vendor and the signed-in user' })
  defaults: { vendorName: string; contactPerson: string; email: string; phone: string | null };
  @ApiPropertyOptional({ type: RfqAcknowledgementResponseDto, nullable: true }) acknowledgement: RfqAcknowledgementResponseDto | null;
}

/** The vendor's RFQs by stage (the counters on its RFQ list). */
export class RfqVendorSummaryDto {
  @ApiProperty({ description: 'Issued, waiting for the Acknowledgement Form' }) awaitingAcknowledgement: number;
  @ApiProperty({ description: 'Acknowledged, response not submitted yet' }) acknowledged: number;
  @ApiProperty({ description: 'Response submitted' }) responded: number;
  @ApiProperty({ description: 'Every RFQ the vendor has acknowledged or declined (any later stage too)' }) acknowledgedTotal: number;
  @ApiProperty() total: number;
}
