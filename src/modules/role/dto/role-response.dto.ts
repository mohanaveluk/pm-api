import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { RoleType } from '../enums/role-type.enum';

export class RoleResponseDto {
  @ApiProperty() id: number;
  @ApiProperty({ description: 'Unique public identifier — the API addresses roles by it' }) guid: string;
  @ApiPropertyOptional({ description: 'The owning organization (from the token of the administrator who manages it)' }) organizationId: string | null;
  @ApiPropertyOptional({ description: 'Server-generated per-organization code (0001, …)' }) code: string | null;
  @ApiProperty() name: string;
  @ApiProperty({ enum: RoleType }) roleType: RoleType;
  @ApiPropertyOptional() description: string | null;
  @ApiPropertyOptional() remarks: string | null;
  @ApiProperty() isActive: boolean;
  @ApiProperty({ description: 'Built-in role: name, type and status are fixed; cannot be deleted' }) isSystem: boolean;
  @ApiProperty({ description: 'Users currently given this role (in your organization)' }) userCount: number;
  @ApiPropertyOptional() createdBy: string | null;
  @ApiPropertyOptional() updatedBy: string | null;
  @ApiPropertyOptional() createdAt: Date | null;
  @ApiPropertyOptional() updatedAt: Date | null;
}

export class RoleListResponseDto {
  @ApiProperty({ type: [RoleResponseDto] }) items: RoleResponseDto[];
  @ApiProperty() total: number;
  @ApiProperty() page: number;
  @ApiProperty() limit: number;
  @ApiProperty() totalPages: number;
}

/** A role offered in the user screens' dropdown. */
export class RoleOptionDto {
  @ApiProperty() id: number;
  @ApiProperty() guid: string;
  @ApiPropertyOptional() code: string | null;
  @ApiProperty() name: string;
  @ApiProperty({ enum: RoleType }) roleType: RoleType;
  @ApiProperty() isSystem: boolean;
}
