import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import { RfqBidRecordStatus, RfqBidType, RfqNdaScope, RfqStatus } from '../enums/rfq.enums';

export class BidListQueryDto {
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number = 1;
  @ApiPropertyOptional({ default: 20 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number = 20;
  @ApiPropertyOptional({ description: 'RFQ number, subject, project, vendor or bid number' }) @IsOptional() @IsString() @MaxLength(200) search?: string;
  @ApiPropertyOptional({ description: 'Set from the active project' }) @IsOptional() @IsUUID() projectId?: string;
  @ApiPropertyOptional({ enum: RfqBidType }) @IsOptional() @IsEnum(RfqBidType) bidType?: RfqBidType;
}

export class BidListItemDto {
  @ApiProperty() masterId: string;
  @ApiProperty({ description: 'The latest issued revision' }) rfqId: string;
  @ApiProperty() rfqNumber: string;
  @ApiProperty() revisionNo: number;
  @ApiProperty() revisionCount: number;
  @ApiPropertyOptional() subject: string | null;
  @ApiPropertyOptional() projectId: string | null;
  @ApiPropertyOptional() projectCode: string | null;
  @ApiPropertyOptional() projectName: string | null;
  @ApiPropertyOptional({ enum: RfqNdaScope }) ndaScope: RfqNdaScope | null;
  @ApiProperty() sealedBid: boolean;
  @ApiProperty({ enum: RfqStatus }) status: RfqStatus;
  @ApiPropertyOptional() bidClosingDate: string | null;
  @ApiProperty() vendorCount: number;
  @ApiProperty({ type: [String] }) vendorNames: string[];
  @ApiProperty({ description: 'Bid records on the latest revision (Technical and Commercial: two per vendor)' }) bidCount: number;
  @ApiProperty({ description: 'Vendors that submitted on the latest revision' }) vendorSubmissionCount: number;
  @ApiProperty({ description: 'Bid records on every revision' }) totalBidCount: number;
  @ApiPropertyOptional() lastSubmittedAt: Date | null;
}

export class BidListResponseDto {
  @ApiProperty({ type: [BidListItemDto] }) items: BidListItemDto[];
  @ApiProperty() total: number;
  @ApiProperty() page: number;
  @ApiProperty() limit: number;
  @ApiProperty() totalPages: number;
}

export class BidRecordDto {
  @ApiProperty() id: string;
  @ApiProperty({ description: 'Bid Submission Number' }) bidNumber: string;
  @ApiProperty({ enum: RfqBidType }) bidType: RfqBidType;
  @ApiProperty({ description: 'Commercial and Budgetary: priced; Technical: unpriced' }) priced: boolean;
  @ApiProperty({ enum: RfqBidRecordStatus }) status: RfqBidRecordStatus;
  @ApiProperty({ description: 'e.g. TECHNICAL_REVIEW_PENDING, COMMERCIAL_SEALED, BID_OPENING_IN_PROGRESS, COMMERCIAL_OPENED…' }) stage: string;
  @ApiProperty() stageLabel: string;
  @ApiProperty() submittedAt: Date;
  @ApiProperty() submissionCount: number;
  @ApiPropertyOptional() sentForEvaluationAt: Date | null;
  @ApiPropertyOptional() sentForEvaluationBy: string | null;
  @ApiProperty() rfqVendorId: string;
  @ApiProperty() vendorId: string;
  @ApiProperty() vendorName: string;
  @ApiPropertyOptional() vendorCode: string | null;
  @ApiProperty({ description: 'Sealed commercial bid not released by the Bid Opening yet' }) pricesLocked: boolean;
  @ApiProperty() needsBidOpening: boolean;
  @ApiProperty() canSendForEvaluation: boolean;
  @ApiProperty() canExportPdf: boolean;
}

export class BidRevisionDto {
  @ApiProperty() rfqId: string;
  @ApiProperty() revisionNo: number;
  @ApiProperty({ enum: RfqStatus }) status: RfqStatus;
  @ApiProperty({ description: 'The current revision (not superseded)' }) current: boolean;
  @ApiPropertyOptional({ enum: RfqNdaScope }) ndaScope: RfqNdaScope | null;
  @ApiProperty() sealedBid: boolean;
  @ApiPropertyOptional() issuedAt: Date | null;
  @ApiPropertyOptional() bidClosingDate: string | null;
  @ApiProperty() vendorCount: number;
  @ApiPropertyOptional({ enum: ['NONE', 'IN_PROGRESS', 'OPENED'], description: 'Sealed bids only' }) bidOpening: 'NONE' | 'IN_PROGRESS' | 'OPENED' | null;
  @ApiProperty({ type: [BidRecordDto] }) bids: BidRecordDto[];
}

export class BidRfqDetailDto {
  @ApiProperty() masterId: string;
  @ApiProperty({ description: 'The latest revision' }) rfqId: string;
  @ApiProperty() rfqNumber: string;
  @ApiPropertyOptional() subject: string | null;
  @ApiPropertyOptional() projectCode: string | null;
  @ApiPropertyOptional() projectName: string | null;
  @ApiPropertyOptional() clientName: string | null;
  @ApiProperty({ type: [BidRevisionDto], description: 'Newest first' }) revisions: BidRevisionDto[];
}
