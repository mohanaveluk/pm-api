import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, ArrayUnique, IsEmail, IsArray, IsBoolean, IsEnum, IsIn, IsInt, IsNotEmpty, IsNumber, IsOptional,
  IsString, IsUUID, IsUrl, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested,
} from 'class-validator';
import {
  RFQ_CHECKLIST_MAX_ITEMS, RFQ_MAX_VENDORS, RFQ_NUMBER_PATTERN, RfqBidStatus, RfqChecklistSection, RfqDeviationCategory, RfqDocumentSection, RfqItemSource, RfqNdaScope, RfqStatus, RfqVendorStatus, RFQ_MAX_ADDITIONAL_TERMS } from '../enums/rfq.enums';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const text = (max = 10000) => [IsOptional(), IsString(), MaxLength(max)];
const OptionalText = (max = 10000): PropertyDecorator =>
  (target, key) => text(max).forEach((d) => d(target, key));

// ── Pieces ───────────────────────────────────────────────────────────

export class RfqDocumentDto {
  @ApiProperty({ enum: RfqDocumentSection })
  @IsEnum(RfqDocumentSection)
  section: RfqDocumentSection;

  @ApiProperty({ example: 'General Terms and Conditions' })
  @IsString() @IsNotEmpty() @MaxLength(255)
  documentName: string;

  @ApiProperty({ description: 'URL returned by POST /rfqs/documents/upload (or of the picked document)' })
  @IsUrl({ require_tld: false }, { message: 'documentUrl must be a URL address' }) @MaxLength(1000)
  documentUrl: string;

  @ApiPropertyOptional({ nullable: true }) @OptionalText(255) fileName?: string | null;
  @ApiPropertyOptional({ nullable: true, description: 'Optional short description (vendor technical documents)' }) @OptionalText(500) shortDescription?: string | null;
  @ApiPropertyOptional({ nullable: true }) @OptionalText(100) mimeType?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional() @IsInt() @Min(0)
  fileSizeBytes?: number | null;

  @ApiPropertyOptional({ nullable: true, description: 'Picked from this material requisition' })
  @IsOptional() @IsUUID()
  sourceRequisitionId?: string | null;

  @ApiPropertyOptional({ nullable: true, description: 'The material requisition document it was picked from' })
  @IsOptional() @IsUUID()
  sourceDocumentId?: string | null;

  @ApiPropertyOptional({ nullable: true, description: "Picked from the vendor's Vendor Master documents" })
  @IsOptional() @IsUUID()
  vendorDocumentId?: string | null;
}

export class RfqItemDto {
  @ApiPropertyOptional({ enum: RfqItemSource, default: RfqItemSource.MATERIAL_REQUISITION })
  @IsOptional() @IsEnum(RfqItemSource)
  source?: RfqItemSource;

  @ApiPropertyOptional({ description: 'The material requisition line put out for quotation (source MATERIAL_REQUISITION)' })
  @ValidateIf((o: RfqItemDto) => (o.source ?? RfqItemSource.MATERIAL_REQUISITION) === RfqItemSource.MATERIAL_REQUISITION)
  @IsUUID('all', { message: 'Pick the material requisition line' })
  requisitionItemId?: string | null;

  @ApiPropertyOptional({ description: 'The Material Master material (source MATERIAL_MASTER)' })
  @ValidateIf((o: RfqItemDto) => o.source === RfqItemSource.MATERIAL_MASTER)
  @IsUUID('all', { message: 'Pick the material' })
  materialId?: string | null;

  @ApiPropertyOptional({ description: 'Uploaded material list line (source FILE_UPLOAD): item code, optional' })
  @ValidateIf((o: RfqItemDto) => o.source === RfqItemSource.FILE_UPLOAD && o.itemCode != null)
  @IsString() @MaxLength(50)
  itemCode?: string | null;

  @ApiPropertyOptional({ description: 'Uploaded material list line (source FILE_UPLOAD): description' })
  @ValidateIf((o: RfqItemDto) => o.source === RfqItemSource.FILE_UPLOAD)
  @IsString() @IsNotEmpty({ message: 'Enter the description of each uploaded line' }) @MaxLength(2000)
  description?: string | null;

  @ApiPropertyOptional({ description: 'Uploaded material list line (source FILE_UPLOAD): unit of measurement' })
  @ValidateIf((o: RfqItemDto) => o.source === RfqItemSource.FILE_UPLOAD)
  @IsString() @IsNotEmpty({ message: 'Enter the UOM of each uploaded line' }) @MaxLength(50)
  uom?: string | null;

  @ApiProperty({ example: 10, description: 'Up to what the requisition line still has open' })
  @Type(() => Number) @IsNumber({ maxDecimalPlaces: 3 }) @Min(0.001)
  rfqQuantity: number;

  @ApiPropertyOptional({ description: 'Uploaded material list line (source FILE_UPLOAD): the URL of the material list file it was read from' })
  @IsOptional() @IsString() @MaxLength(1000)
  materialListUrl?: string | null;
}

export class RfqComplianceDto {
  @ApiPropertyOptional({ description: 'Existing RFQ compliance item (keeps the vendor answers)' })
  @IsOptional() @IsUUID()
  id?: string;

  @ApiProperty({ example: 'Material to ASTM A106 Gr. B, seamless' })
  @IsString() @IsNotEmpty({ message: 'Requirement is required' }) @MaxLength(2000)
  requirement: string;

  @ApiPropertyOptional({ description: 'The material requisition compliance item it was brought in from' })
  @IsOptional() @IsUUID()
  sourceComplianceId?: string | null;
}

/** One item of the RFQ's bid checklist (what the vendor's offer must include). */
export class RfqChecklistTemplateItemDto {
  @ApiPropertyOptional({ example: 'DATASHEETS', description: 'Existing item key (keep it); omit for a new item' })
  @IsOptional() @IsString() @Matches(/^[A-Z0-9_]{1,50}$/, { message: 'Invalid checklist key' })
  key?: string;

  @ApiProperty({ enum: RfqChecklistSection })
  @IsEnum(RfqChecklistSection)
  section: RfqChecklistSection;

  @ApiProperty({ example: 'Test certificates' })
  @IsString() @IsNotEmpty({ message: 'Enter the checklist item' }) @MaxLength(200)
  label: string;
}

// ── Buyer: create / update ───────────────────────────────────────────

export class CreateRfqDto {
  // NOTE: `code` is absent by design — it is server-generated (0001, 0002, …).

  @ApiPropertyOptional({ nullable: true, description: 'Leave empty to use the system code. Only on the first revision while it is a draft.' })
  @IsOptional() @IsString() @MaxLength(50)
  @Matches(RFQ_NUMBER_PATTERN, { message: 'RFQ number: start with a letter or digit; then letters, digits, spaces, - _ / . (max 50)' })
  rfqNumber?: string | null;

  @ApiPropertyOptional({ enum: RfqItemSource, default: RfqItemSource.MATERIAL_REQUISITION, description: 'Where the price-schedule materials come from' })
  @IsOptional() @IsEnum(RfqItemSource)
  materialSource?: RfqItemSource;

  // NOTE: revisionNo is absent by design — 0 on create, then +1 per "New Version".

  @ApiProperty() @IsUUID()
  projectId: string;

  @ApiPropertyOptional({ nullable: true, description: "The project's client when omitted" })
  @IsOptional() @IsUUID()
  clientId?: string | null;

  @ApiPropertyOptional({ nullable: true, example: '2026-12-15', description: 'Today or later' })
  @IsOptional() @Matches(ISO_DATE, { message: 'bidClosingDate must be YYYY-MM-DD' })
  bidClosingDate?: string | null;

  @ApiPropertyOptional({ default: false })
  @IsOptional() @IsBoolean()
  sealedBid?: boolean;

  @ApiPropertyOptional({ enum: RfqNdaScope, nullable: true, description: 'Type of Bid (required to issue)' })
  @IsOptional() @IsEnum(RfqNdaScope)
  ndaScope?: RfqNdaScope | null;

  @ApiPropertyOptional({ type: [String], description: 'Vendors from the Vendor Master, in order (at least one to issue); replaces the stored list' })
  @IsOptional() @IsArray() @ArrayMaxSize(RFQ_MAX_VENDORS) @ArrayUnique({ message: 'A vendor is selected twice' })
  @IsUUID('all', { each: true })
  vendorIds?: string[];

  @ApiPropertyOptional() @OptionalText(500) subject?: string | null;
  @ApiPropertyOptional() @OptionalText() content?: string | null;
  @ApiPropertyOptional() @OptionalText() instructionsToBidders?: string | null;

  @ApiPropertyOptional() @OptionalText() scopeDescription?: string | null;
  @ApiPropertyOptional() @OptionalText() scopeQuantityNotes?: string | null;
  @ApiPropertyOptional() @OptionalText() deliveryLocation?: string | null;
  @ApiPropertyOptional() @OptionalText() deliverySchedule?: string | null;

  @ApiPropertyOptional() @OptionalText() materialGradeStandards?: string | null;
  @ApiPropertyOptional() @OptionalText() designConditions?: string | null;
  @ApiPropertyOptional() @OptionalText() dimensionalRequirements?: string | null;
  @ApiPropertyOptional() @OptionalText() applicableCodes?: string | null;
  @ApiPropertyOptional() @OptionalText() qualityRequirements?: string | null;
  @ApiPropertyOptional() @OptionalText() regulatoryCompliance?: string | null;
  @ApiPropertyOptional() @OptionalText() inspectionTesting?: string | null;
  @ApiPropertyOptional() @OptionalText() documentationRequirements?: string | null;

  @ApiPropertyOptional() @OptionalText() pricingFormat?: string | null;
  @ApiPropertyOptional() @OptionalText() incoterms?: string | null;
  @ApiPropertyOptional() @OptionalText() paymentTerms?: string | null;
  @ApiPropertyOptional() @OptionalText() taxesDuties?: string | null;
  @ApiPropertyOptional() @OptionalText() warranty?: string | null;
  @ApiPropertyOptional() @OptionalText() liquidatedDamages?: string | null;
  @ApiPropertyOptional() @OptionalText() performanceGuarantee?: string | null;
  @ApiPropertyOptional() @OptionalText() insuranceRequirements?: string | null;
  @ApiPropertyOptional() @OptionalText() packingMarking?: string | null;
  @ApiPropertyOptional() @OptionalText() commercialDocumentation?: string | null;
  @ApiPropertyOptional({ description: 'Additional qualification documents required from the vendors' }) @OptionalText() additionalQualificationRequirements?: string | null;

  @ApiPropertyOptional({ type: [String], description: 'Approved material requisitions the RFQ is raised from' })
  @IsOptional() @IsArray() @ArrayMaxSize(50) @ArrayUnique() @IsUUID('all', { each: true })
  requisitionIds?: string[];

  @ApiPropertyOptional({ type: [RfqItemDto], description: 'The complete price schedule; replaces the stored one' })
  @IsOptional() @IsArray() @ArrayMaxSize(2000) @ValidateNested({ each: true }) @Type(() => RfqItemDto)
  items?: RfqItemDto[];

  @ApiPropertyOptional({ type: [RfqComplianceDto], description: 'The complete compliance list, in Sr# order' })
  @IsOptional() @IsArray() @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => RfqComplianceDto)
  compliances?: RfqComplianceDto[];

  @ApiPropertyOptional({ type: [RfqDocumentDto], description: "The buyer's documents (package sections only)" })
  @IsOptional() @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => RfqDocumentDto)
  documents?: RfqDocumentDto[];

  @ApiPropertyOptional({
    type: [RfqChecklistTemplateItemDto],
    description: 'The complete bid checklist, in order (drafts only); replaces the stored one. Omitted on create: the default checklist.',
  })
  @IsOptional() @IsArray() @ArrayMaxSize(RFQ_CHECKLIST_MAX_ITEMS) @ValidateNested({ each: true }) @Type(() => RfqChecklistTemplateItemDto)
  checklist?: RfqChecklistTemplateItemDto[];
}

export class UpdateRfqDto extends PartialType(CreateRfqDto) {}

// ── Vendor: the quotation ────────────────────────────────────────────

export class RfqItemPriceDto {
  @ApiProperty({ description: 'The price-schedule line (rfq item id)' }) @IsUUID()
  id: string;

  @ApiPropertyOptional({ enum: RfqBidStatus, nullable: true, description: 'BID needs a unit price; NOT_TO_BID needs none and is left out of the totals' })
  @IsOptional() @IsEnum(RfqBidStatus)
  bidStatus?: RfqBidStatus | null;

  @ApiPropertyOptional({ nullable: true }) @IsOptional() @Type(() => Number) @IsNumber() @Min(0)
  unitPrice?: number | null;

  @ApiPropertyOptional({ nullable: true, description: 'Quoted currency → USD' })
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0)
  exchangeRate?: number | null;

  @ApiPropertyOptional({ nullable: true, example: '12 weeks ex-works' }) @OptionalText(100)
  deliveryDuration?: string | null;

  @ApiPropertyOptional({ nullable: true }) @OptionalText(2000)
  remarks?: string | null;
}

export class RfqOtherChargeDto {
  @ApiProperty({ example: 'Freight charges' })
  @IsString() @IsNotEmpty({ message: 'Enter the title of the charge' }) @MaxLength(255)
  title: string;

  @ApiPropertyOptional({ example: 'Sea freight to site, including insurance', nullable: true }) @OptionalText(1000)
  description?: string | null;

  @ApiProperty({ example: 1250 })
  @Type(() => Number) @IsNumber() @Min(0)
  amount: number;
}

export class RfqChecklistAnswerDto {
  @ApiProperty({ example: 'DATASHEETS' }) @IsString() @MaxLength(50)
  key: string;

  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsBoolean()
  provided?: boolean | null;

  @ApiPropertyOptional({ nullable: true, description: 'Required when provided is false' }) @OptionalText(2000)
  reason?: string | null;
}

export class RfqComplianceAnswerDto {
  @ApiProperty({ description: 'The compliance requirement (rfq compliance id)' }) @IsUUID()
  id: string;

  @ApiPropertyOptional({ nullable: true }) @OptionalText(2000)
  vendorResponse?: string | null;

  @ApiPropertyOptional({ nullable: true }) @IsOptional() @IsBoolean()
  compliant?: boolean | null;

  @ApiPropertyOptional({ nullable: true, description: 'Required when compliant is false' }) @OptionalText(2000)
  remarks?: string | null;
}

export class RfqDeviationDto {
  @ApiPropertyOptional({ enum: RfqDeviationCategory, default: RfqDeviationCategory.TECHNICAL })
  @IsOptional() @IsEnum(RfqDeviationCategory)
  category?: RfqDeviationCategory;

  @ApiProperty({ example: '4.2.1' })
  @IsString() @IsNotEmpty({ message: 'Clause No. is required' }) @MaxLength(50)
  clauseNo: string;

  @ApiProperty({ example: 'Hydrotest at 1.5 x design pressure' })
  @IsString() @IsNotEmpty({ message: 'RFQ requirement is required' }) @MaxLength(2000)
  rfqRequirement: string;

  @ApiPropertyOptional({ default: false }) @IsOptional() @IsBoolean()
  vendorDeviation?: boolean;

  @ApiPropertyOptional({ nullable: true, description: 'Required when vendorDeviation is false' }) @OptionalText(2000)
  justification?: string | null;
}

/** One Additional Term of the vendor's Commercial Terms: both parts required. */
export class RfqAdditionalTermDto {
  @ApiProperty({ example: 'Delivery Terms' }) @IsString() @IsNotEmpty() @MaxLength(200) label: string;
  @ApiProperty({ example: 'Delivery shall be completed within 30 days.' }) @IsString() @IsNotEmpty() @MaxLength(10000) terms: string;
}

/** The vendor's Commercial Terms (RFQ-COM-001). Blank clears a field. */
export class RfqVendorCommercialTermsDto {
  @ApiPropertyOptional() @OptionalText() pricingFormat?: string | null;
  @ApiPropertyOptional() @OptionalText() incoterms?: string | null;
  @ApiPropertyOptional() @OptionalText() paymentTerms?: string | null;
  @ApiPropertyOptional() @OptionalText() taxesDuties?: string | null;
  @ApiPropertyOptional() @OptionalText() warranty?: string | null;
  @ApiPropertyOptional() @OptionalText() liquidatedDamages?: string | null;
  @ApiPropertyOptional() @OptionalText() performanceGuarantee?: string | null;
  @ApiPropertyOptional() @OptionalText() insuranceRequirements?: string | null;
  @ApiPropertyOptional() @OptionalText() packingMarking?: string | null;
  @ApiPropertyOptional() @OptionalText() commercialDocumentation?: string | null;
  @ApiPropertyOptional({ description: 'Commercial remarks or clarifications' }) @OptionalText() remarks?: string | null;
}

export class RfqVendorResponseDto {
  @ApiPropertyOptional({ nullable: true, example: 'QT-2027-0042', description: 'The vendor\'s own reference number for this quotation' })
  @IsOptional() @IsString() @MaxLength(100)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  quotationReference?: string | null;

  @ApiPropertyOptional({ nullable: true, example: 'EUR' })
  @IsOptional() @Matches(/^[A-Za-z]{3}$/, { message: 'quotedCurrency must be a 3-letter currency code' })
  @Transform(({ value }) => (typeof value === 'string' ? value.toUpperCase() : value))
  quotedCurrency?: string | null;

  @ApiPropertyOptional({ type: [RfqItemPriceDto] })
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => RfqItemPriceDto)
  items?: RfqItemPriceDto[];

  @ApiPropertyOptional({ type: [RfqOtherChargeDto], description: 'Complete set; replaces the stored one' })
  @IsOptional() @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => RfqOtherChargeDto)
  otherCharges?: RfqOtherChargeDto[];

  @ApiPropertyOptional({ type: [RfqOtherChargeDto], description: 'Optional charges (complete set; replaces the stored one) — not added to the quotation total' })
  @IsOptional() @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => RfqOtherChargeDto)
  optionalCharges?: RfqOtherChargeDto[];

  @ApiPropertyOptional({ type: [RfqChecklistAnswerDto] })
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => RfqChecklistAnswerDto)
  checklist?: RfqChecklistAnswerDto[];

  @ApiPropertyOptional({ type: [RfqComplianceAnswerDto] })
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => RfqComplianceAnswerDto)
  compliances?: RfqComplianceAnswerDto[];

  @ApiPropertyOptional({ type: [RfqDeviationDto], description: 'Technical and commercial deviations — complete set, in Sr# order per category; replaces the stored one' })
  @IsOptional() @IsArray() @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => RfqDeviationDto)
  deviations?: RfqDeviationDto[];

  @ApiPropertyOptional({ type: [RfqDocumentDto], description: 'Qualification documents (section VENDOR_QUALIFICATION). Every active Vendor Master document is always included.' })
  @IsOptional() @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => RfqDocumentDto)
  qualificationDocuments?: RfqDocumentDto[];

  @ApiPropertyOptional({ type: RfqVendorCommercialTermsDto, description: 'Commercial Terms (replaces what was saved)' })
  @IsOptional() @ValidateNested() @Type(() => RfqVendorCommercialTermsDto)
  commercialTerms?: RfqVendorCommercialTermsDto;

  @ApiPropertyOptional({ type: [RfqAdditionalTermDto], description: 'Additional Terms, in order (replaces what was saved; at most 100)' })
  @IsOptional() @IsArray() @ArrayMaxSize(RFQ_MAX_ADDITIONAL_TERMS, { message: 'You can add a maximum of 100 additional terms.' })
  @ValidateNested({ each: true }) @Type(() => RfqAdditionalTermDto)
  additionalTerms?: RfqAdditionalTermDto[];

  @ApiPropertyOptional({ type: [RfqDocumentDto], description: 'Vendor Technical Documents (section VENDOR_TECHNICAL; replaces what was saved)' })
  @IsOptional() @IsArray() @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => RfqDocumentDto)
  technicalDocuments?: RfqDocumentDto[];

  @ApiPropertyOptional({ default: false, description: 'true submits the response (vendor status RESPONDED; the buyer is emailed); it can still be revised' })
  @IsOptional() @IsBoolean()
  submit?: boolean;
}

// ── Status & queries ─────────────────────────────────────────────────

export class UpdateRfqStatusDto {
  @ApiProperty({ enum: [RfqStatus.COMPLETED, RfqStatus.APPROVED, RfqStatus.CANCELLED] })
  @IsIn([RfqStatus.COMPLETED, RfqStatus.APPROVED, RfqStatus.CANCELLED])
  status: RfqStatus;
}

/** Extend the bid closing date of an issued revision (BID-001): a later date and the reason. */
export class ExtendRfqBidClosingDto {
  @ApiProperty({ example: '2027-01-15', description: 'The new bid closing date — later than the current one, today or later' })
  @Matches(ISO_DATE, { message: 'bidClosingDate must be YYYY-MM-DD' })
  bidClosingDate: string;

  @ApiProperty({ example: 'Vendors asked for more time to prepare the technical documents' })
  @IsString() @IsNotEmpty({ message: 'Enter the reason for the extension' }) @MaxLength(500)
  reason: string;
}

export const RFQ_SORT_FIELDS = ['rfqNumber', 'issueDate', 'bidClosingDate', 'status', 'createdAt', 'updatedAt'] as const;

export class RfqQueryDto {
  @ApiPropertyOptional({ description: 'RFQ number, subject, project, client or vendor' })
  @IsOptional() @IsString() @MaxLength(200)
  search?: string;

  @ApiPropertyOptional({ enum: RfqStatus }) @IsOptional() @IsEnum(RfqStatus)
  status?: RfqStatus;

  @ApiPropertyOptional() @IsOptional() @IsUUID()
  projectId?: string;

  @ApiPropertyOptional() @IsOptional() @IsUUID()
  vendorId?: string;

  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ default: 20 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100)
  limit?: number = 20;

  @ApiPropertyOptional({ enum: RFQ_SORT_FIELDS, default: 'createdAt' })
  @IsOptional() @IsIn(RFQ_SORT_FIELDS as unknown as string[])
  sortBy?: string = 'createdAt';

  @ApiPropertyOptional({ enum: ['ASC', 'DESC'], default: 'DESC' }) @IsOptional() @IsIn(['ASC', 'DESC'])
  sortOrder?: 'ASC' | 'DESC' = 'DESC';

  @ApiPropertyOptional({ enum: ['project'], description: 'Order the page by project first (grouped view); the response then carries each group\'s totals' })
  @IsOptional() @IsIn(['project'])
  groupBy?: 'project';

  @ApiPropertyOptional({ enum: RfqVendorStatus, isArray: true, description: "Vendor list: only RFQs where the vendor's own status is one of these (comma-separated)" })
  @IsOptional()
  @Transform(({ value }) => (Array.isArray(value) ? value : String(value).split(',')).map((v: string) => v.trim()).filter(Boolean))
  @IsEnum(RfqVendorStatus, { each: true })
  vendorStatus?: RfqVendorStatus[];

  @ApiPropertyOptional({ description: 'Vendor list ("Submit Quotation"): only RFQs the vendor can quote on or has quoted — issued (acknowledgement is optional), acknowledged or submitted; declined ones are left out' })
  @IsOptional() @Transform(({ value }) => value === true || value === 'true') @IsBoolean()
  forQuotation?: boolean;

  @ApiPropertyOptional({ description: 'Also list superseded revisions (default: hidden). Buyers: the older revisions of each RFQ; vendors: revisions replaced by a newer one' })
  @IsOptional() @Transform(({ value }) => value === true || value === 'true') @IsBoolean()
  includeSuperseded?: boolean;
}

export class RfqRequisitionOptionsQueryDto {
  @ApiPropertyOptional({ description: 'MR number, description, project or client' })
  @IsOptional() @IsString() @MaxLength(200)
  search?: string;

  @ApiPropertyOptional({ description: 'Only the requisitions of this project' })
  @IsOptional() @IsUUID()
  projectId?: string;

  @ApiPropertyOptional({ description: 'The RFQ being edited — its own reservation does not count against the balance' })
  @IsOptional() @IsUUID()
  excludeRfqId?: string;
}

export class RfqRequisitionContentQueryDto {
  @ApiProperty({ description: 'Comma-separated requisition ids' })
  @Transform(({ value }) => (Array.isArray(value) ? value : String(value ?? '').split(',').map((v) => v.trim()).filter(Boolean)))
  @IsArray() @ArrayMaxSize(50) @IsUUID('all', { each: true })
  ids: string[];

  @ApiPropertyOptional({ description: 'The RFQ being edited — its own quantities do not count against the balance' })
  @IsOptional() @IsUUID()
  excludeRfqId?: string;
}

export class RfqMaterialOptionsQueryDto {
  @ApiPropertyOptional({ description: 'Material code, description, group, commodity (category), manufacturer or part number' })
  @IsOptional() @IsString() @MaxLength(200)
  search?: string;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ default: 10 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100)
  limit?: number = 10;
}

export class RfqVendorOptionsQueryDto {
  @ApiPropertyOptional({ description: 'Vendor code, name or email' })
  @IsOptional() @IsString() @MaxLength(200)
  search?: string;
}

// ── Vendor: RFQ Acknowledgement Form ─────────────────────────────────

export class RfqAcknowledgementDto {
  @ApiProperty({ description: 'Vendor confirms participation' })
  @IsBoolean()
  participate: boolean;

  @ApiPropertyOptional({ description: 'Will the vendor submit a quotation — required when it participates' })
  @IsOptional() @IsBoolean()
  willSubmitQuotation?: boolean | null;

  @ApiProperty({ maxLength: 200 }) @IsString() @IsNotEmpty() @MaxLength(200)
  vendorName: string;

  @ApiProperty({ maxLength: 150 }) @IsString() @IsNotEmpty() @MaxLength(150)
  contactPerson: string;

  @ApiProperty({ maxLength: 150 }) @IsEmail() @MaxLength(150)
  email: string;

  @ApiPropertyOptional({ maxLength: 50 }) @OptionalText(50)
  phone?: string | null;

  @ApiPropertyOptional({ type: [RfqDocumentDto], description: 'The acknowledgement documents (section ACKNOWLEDGEMENT) — optional' })
  @IsOptional() @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => RfqDocumentDto)
  documents?: RfqDocumentDto[];
}

// ── Revisions, vendors and sharing ───────────────────────────────────

export class RfqShareResponseDto {
  @ApiProperty({ type: [String], description: 'Material requisition users to send the response to' })
  @IsArray() @ArrayMinSize(1, { message: 'Choose at least one recipient' }) @ArrayMaxSize(50) @ArrayUnique()
  @IsUUID('all', { each: true })
  userIds: string[];

  @ApiPropertyOptional({ default: false, description: 'Include unit / total prices and currency (left out unless true)' })
  @IsOptional() @IsBoolean()
  includePrices?: boolean;

  @ApiPropertyOptional({ nullable: true, maxLength: 2000 }) @OptionalText(2000)
  message?: string | null;
}
