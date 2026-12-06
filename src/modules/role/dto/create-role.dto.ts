import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsEnum, IsNotEmpty, IsOptional, IsString, Length, Matches, MaxLength } from 'class-validator';
import { RoleType } from '../enums/role-type.enum';

export class CreateRoleDto {
  // NOTE: `code` is absent by design — it is server-generated as a
  // per-organization sequence starting at 0001. Organization comes from the token.

  @ApiProperty({ example: 'Site Buyer', description: 'Role name (unique among your roles and the system roles)' })
  @IsString()
  @IsNotEmpty()
  @Length(2, 100)
  @Matches(/^[A-Za-z0-9][A-Za-z0-9 &()\-_/.]*$/, { message: 'Role name: letters, digits, spaces and & ( ) - _ / . only' })
  name: string;

  @ApiProperty({ enum: RoleType, example: RoleType.INTERNAL, description: 'Internal staff or external (vendor-side) users' })
  @IsEnum(RoleType)
  roleType: RoleType;

  @ApiPropertyOptional({ example: 'Raises RFQs for site purchases' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string | null;

  @ApiPropertyOptional({ example: true, description: 'Whether the role is active (default true)' })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ example: 'Created during org setup' })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  remarks?: string | null;
}
