import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsEnum, IsIn, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { RoleType } from '../enums/role-type.enum';

export const ROLE_SORT_FIELDS = ['name', 'code', 'roleType', 'createdAt'] as const;

export class RoleQueryDto {
  @ApiPropertyOptional({ description: 'Search by name, code or description' })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({ description: 'Filter by active status' })
  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ enum: RoleType, description: 'Filter by role type' })
  @IsOptional()
  @IsEnum(RoleType)
  roleType?: RoleType;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number = 20;

  @ApiPropertyOptional({ enum: ROLE_SORT_FIELDS, default: 'name' })
  @IsOptional()
  @IsString()
  sortBy?: string = 'name';

  @ApiPropertyOptional({ enum: ['ASC', 'DESC'], default: 'ASC' })
  @IsOptional()
  @IsIn(['ASC', 'DESC'])
  sortOrder?: 'ASC' | 'DESC' = 'ASC';
}

export class RoleOptionsQueryDto {
  @ApiPropertyOptional({ enum: RoleType, description: 'Only roles of this type (e.g. EXTERNAL for a vendor-side user)' })
  @IsOptional()
  @IsEnum(RoleType)
  roleType?: RoleType;
}
