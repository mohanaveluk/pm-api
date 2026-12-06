import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayUnique, IsBoolean, IsEmail, IsEnum, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, IsUUID, Matches,
  Max, MaxLength, Min, MinLength, ValidateNested,
} from 'class-validator';
import { AuthorizationStatus, AuthorizedUserType } from '../enums/bid-opening.enums';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

/** A new external authorized person (an account is created and an activation link emailed). */
export class NewExternalUserDto {
  @ApiProperty({ example: 'David Lee' })
  @Transform(trim) @IsString() @IsNotEmpty({ message: 'Full name is required' }) @MinLength(2) @MaxLength(150)
  fullName: string;

  @ApiProperty({ example: 'david@abc-inspection.com' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsEmail({}, { message: 'Enter a valid email address' }) @MaxLength(255)
  email: string;

  @ApiPropertyOptional({ example: '+971 50 123 4567' })
  @IsOptional() @Transform(trim) @IsString() @MaxLength(30) @Matches(/^[+\d][\d\s\-()]{5,29}$/, { message: 'Enter a valid mobile number' })
  mobile?: string | null;

  @ApiPropertyOptional({ example: 'ABC Inspection Ltd' })
  @IsOptional() @Transform(trim) @IsString() @MaxLength(255)
  companyName?: string | null;

  @ApiPropertyOptional({ example: 'Lead Inspector' })
  @IsOptional() @Transform(trim) @IsString() @MaxLength(150)
  designation?: string | null;

  @ApiPropertyOptional({ example: 'United Arab Emirates' })
  @IsOptional() @Transform(trim) @IsString() @MaxLength(100)
  country?: string | null;
}

/** Who is authorized: existing internal users, existing external accounts and new external people. */
export class AuthorizedUsersDto {
  @ApiPropertyOptional({ type: [String], description: 'Active internal users of the organization' })
  @IsOptional() @IsUUID('all', { each: true }) @ArrayUnique() @ArrayMaxSize(200)
  internalUserIds?: string[];

  @ApiPropertyOptional({ type: [String], description: 'Existing external authorized accounts (BidOpener)' })
  @IsOptional() @IsUUID('all', { each: true }) @ArrayUnique() @ArrayMaxSize(200)
  externalUserIds?: string[];

  @ApiPropertyOptional({ type: [NewExternalUserDto] })
  @IsOptional() @ValidateNested({ each: true }) @Type(() => NewExternalUserDto) @ArrayMaxSize(50)
  newExternalUsers?: NewExternalUserDto[];
}

export class AuthorizationSettingsDto extends AuthorizedUsersDto {
  @ApiPropertyOptional({ default: 3, description: 'Distinct authorized participants an opening needs' })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50)
  minimumRequiredParticipants?: number;

  @ApiPropertyOptional({ default: true })
  @IsOptional() @IsBoolean()
  requireMinimumParticipants?: boolean;

  @ApiPropertyOptional({ default: false, description: 'Every active authorized user must take part' })
  @IsOptional() @IsBoolean()
  requireAllAssignedUsers?: boolean;

  @ApiPropertyOptional({ example: '2026-12-04', description: 'Defaults to today' })
  @IsOptional() @Matches(ISO_DATE, { message: 'validFrom must be YYYY-MM-DD' })
  validFrom?: string;

  @ApiPropertyOptional({ example: '2027-12-31', nullable: true })
  @IsOptional() @Matches(ISO_DATE, { message: 'validUntil must be YYYY-MM-DD' })
  validUntil?: string | null;

  @ApiPropertyOptional({ enum: AuthorizationStatus, default: AuthorizationStatus.ACTIVE })
  @IsOptional() @IsEnum(AuthorizationStatus)
  status?: AuthorizationStatus;

  @ApiPropertyOptional()
  @IsOptional() @IsString() @MaxLength(2000)
  remarks?: string | null;
}

export class CreateAuthorizationDto extends AuthorizationSettingsDto {
  @ApiProperty({ description: 'The project (one live authorization per project)' })
  @IsUUID()
  projectId: string;
}

/**
 * Update: settings, and — when given — the complete list of authorized users
 * (users left out are revoked; revoked users put back are reactivated).
 */
export class UpdateAuthorizationDto extends PartialType(AuthorizationSettingsDto) {}

export class AuthorizationStatusDto {
  @ApiProperty({ enum: AuthorizationStatus })
  @IsEnum(AuthorizationStatus)
  status: AuthorizationStatus;
}

export const AUTHORIZATION_SORT_FIELDS = ['projectCode', 'projectName', 'clientName', 'status', 'createdAt'] as const;

export class AuthorizationQueryDto {
  @ApiPropertyOptional({ description: 'Project code or name' })
  @IsOptional() @IsString() @MaxLength(200)
  search?: string;

  @ApiPropertyOptional({ description: 'Client code or name' })
  @IsOptional() @IsString() @MaxLength(200)
  client?: string;

  @ApiPropertyOptional({ enum: AuthorizedUserType, description: 'Only authorizations with active users of this type' })
  @IsOptional() @IsEnum(AuthorizedUserType)
  userType?: AuthorizedUserType;

  @ApiPropertyOptional({ enum: AuthorizationStatus })
  @IsOptional() @IsEnum(AuthorizationStatus)
  status?: AuthorizationStatus;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ default: 20 })
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100)
  limit?: number = 20;

  @ApiPropertyOptional({ enum: AUTHORIZATION_SORT_FIELDS, default: 'createdAt' })
  @IsOptional() @IsIn(AUTHORIZATION_SORT_FIELDS as unknown as string[])
  sortBy?: (typeof AUTHORIZATION_SORT_FIELDS)[number] = 'createdAt';

  @ApiPropertyOptional({ enum: ['ASC', 'DESC'], default: 'DESC' })
  @IsOptional() @IsIn(['ASC', 'DESC'])
  sortOrder?: 'ASC' | 'DESC' = 'DESC';
}

export class SearchQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(200)
  search?: string;
}

// ── Responses ──────────────────────────────────────────────────────────

export class AuthorizedUserResponseDto {
  @ApiProperty() id: string;
  @ApiProperty() userId: string;
  @ApiProperty({ enum: AuthorizedUserType }) userType: AuthorizedUserType;
  @ApiProperty() name: string;
  @ApiProperty() email: string;
  @ApiPropertyOptional({ description: 'Internal: position; external: designation' }) designation: string | null;
  @ApiPropertyOptional({ description: 'Internal: role; external: company' }) organizationOrRole: string | null;
  @ApiPropertyOptional() companyName: string | null;
  @ApiPropertyOptional() roleName: string | null;
  @ApiProperty({ description: 'ACTIVE / INACTIVE / EXPIRED (expiry worked out from validUntil)' }) status: string;
  @ApiProperty() invitationStatus: string;
  @ApiPropertyOptional() invitationError: string | null;
  @ApiProperty({ description: 'External account activated (always true for internal users)' }) accountActive: boolean;
  @ApiProperty() assignedBy: string;
  @ApiProperty() assignedAt: Date;
  @ApiPropertyOptional() activatedAt: Date | null;
  @ApiProperty() validFrom: string;
  @ApiPropertyOptional() validUntil: string | null;
  @ApiPropertyOptional() deactivatedBy: string | null;
  @ApiPropertyOptional() deactivatedAt: Date | null;
}

export class AuthorizationResponseDto {
  @ApiProperty() id: string;
  @ApiProperty() projectId: string;
  @ApiProperty() projectCode: string;
  @ApiProperty() projectName: string;
  @ApiPropertyOptional() clientId: string | null;
  @ApiPropertyOptional() clientCode: string | null;
  @ApiPropertyOptional() clientName: string | null;
  @ApiProperty() minimumRequiredParticipants: number;
  @ApiProperty() requireMinimumParticipants: boolean;
  @ApiProperty() requireAllAssignedUsers: boolean;
  @ApiProperty() validFrom: string;
  @ApiPropertyOptional() validUntil: string | null;
  @ApiProperty() status: AuthorizationStatus;
  @ApiPropertyOptional() remarks: string | null;
  @ApiProperty({ type: [AuthorizedUserResponseDto], description: 'Active and revoked users (revoked last)' }) users: AuthorizedUserResponseDto[];
  @ApiProperty() activeUserCount: number;
  @ApiProperty() internalUserCount: number;
  @ApiProperty() externalUserCount: number;
  @ApiProperty({ description: 'Participants an opening needs (minimum, or every assigned user)' }) requiredParticipants: number;
  @ApiProperty({ description: 'Enough eligible (active, activated, in validity) users to reach the quorum' }) quorumReachable: boolean;
  @ApiPropertyOptional() createdBy: string | null;
  @ApiProperty() createdAt: Date;
  @ApiPropertyOptional() updatedBy: string | null;
  @ApiProperty() updatedAt: Date;
}

export class AuthorizationListResponseDto {
  @ApiProperty({ type: [AuthorizationResponseDto] }) items: AuthorizationResponseDto[];
  @ApiProperty() total: number;
  @ApiProperty() page: number;
  @ApiProperty() limit: number;
  @ApiProperty() totalPages: number;
}

export class AuthorizationProjectOptionDto {
  @ApiProperty() id: string;
  @ApiProperty() code: string;
  @ApiProperty() projectName: string;
  @ApiProperty() status: string;
  @ApiPropertyOptional() clientId: string | null;
  @ApiPropertyOptional() clientCode: string | null;
  @ApiPropertyOptional() clientName: string | null;
  @ApiPropertyOptional({ description: 'The project already has an authorization (edit it instead)' }) authorizationId: string | null;
}

export class EligibleInternalUserDto {
  @ApiProperty() id: string;
  @ApiProperty() name: string;
  @ApiProperty() email: string;
  @ApiPropertyOptional() position: string | null;
  @ApiPropertyOptional() roleName: string | null;
  @ApiProperty({ description: 'ProcurementManager — recommended as bid opener' }) recommended: boolean;
  @ApiProperty({ description: 'Already actively authorized on the project' }) alreadyAssigned: boolean;
}

export class EligibleExternalUserDto {
  @ApiProperty() id: string;
  @ApiProperty() name: string;
  @ApiProperty() email: string;
  @ApiPropertyOptional() companyName: string | null;
  @ApiPropertyOptional() designation: string | null;
  @ApiPropertyOptional({ description: 'Role of the account (e.g. BidOpener, Vendor)' }) roleName: string | null;
  @ApiProperty({ description: 'Can take part in an opening now: active and verified (or activated) account' }) accountActive: boolean;
  @ApiProperty() alreadyAssigned: boolean;
}

export class EligibleUsersDto {
  @ApiProperty({ type: [EligibleInternalUserDto] }) internal: EligibleInternalUserDto[];
  @ApiProperty({ type: [EligibleExternalUserDto] }) external: EligibleExternalUserDto[];
}
