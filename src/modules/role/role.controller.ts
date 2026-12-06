import {
  Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Put, Query, Request, UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiOperation, ApiParam, ApiResponse, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';
import { RolesGuard } from 'src/common/guards/roles.guard';
import { Roles } from 'src/common/decorators/roles.decorator';
import { ResponseDto } from 'src/common/dto/response.dto';
import { RoleService } from './role.service';
import { CreateRoleDto } from './dto/create-role.dto';
import { UpdateRoleDto } from './dto/update-role.dto';
import { RoleOptionsQueryDto, RoleQueryDto } from './dto/role-query.dto';
import { RoleListResponseDto, RoleOptionDto, RoleResponseDto } from './dto/role-response.dto';

const WRITERS = ['OrganizationAdmin', 'SuperAdmin'];
const READERS = WRITERS;

@ApiTags('Roles')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('roles')
export class RoleController {
  constructor(private readonly roleService: RoleService) {}

  @Post()
  @Roles(...WRITERS)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a role', description: 'The code is server-generated (0001, 0002, …) per organization and immutable.' })
  @ApiBody({ type: CreateRoleDto })
  @ApiResponse({ status: 201, type: RoleResponseDto })
  @ApiResponse({ status: 409, description: 'A role (or system role) with this name already exists' })
  async create(@Body() dto: CreateRoleDto, @Request() req: any): Promise<ResponseDto<RoleResponseDto>> {
    return ResponseDto.created(await this.roleService.create(req.user.organizationId, dto, req.user.email), 'Role created successfully');
  }

  @Get()
  @Roles(...READERS)
  @ApiOperation({ summary: 'List the organization\'s roles (built-in and its own) with paging, search and filters' })
  @ApiResponse({ status: 200, type: RoleListResponseDto })
  async findAll(@Query() query: RoleQueryDto, @Request() req: any): Promise<ResponseDto<RoleListResponseDto>> {
    return ResponseDto.success(await this.roleService.findAll(req.user.organizationId, query));
  }

  @Get('options')
  @ApiOperation({ summary: 'Active roles of the organization for the user screens, optionally of one type' })
  @ApiResponse({ status: 200, type: [RoleOptionDto] })
  async options(@Query() query: RoleOptionsQueryDto, @Request() req: any): Promise<ResponseDto<RoleOptionDto[]>> {
    return ResponseDto.success(await this.roleService.findOptions(req.user.organizationId, query));
  }

  @Get(':guid')
  @Roles(...READERS)
  @ApiOperation({ summary: 'Get a role' })
  @ApiParam({ name: 'guid', description: 'Role guid (unique)' })
  @ApiResponse({ status: 200, type: RoleResponseDto })
  @ApiResponse({ status: 404, description: 'Role not found' })
  async findOne(@Param('guid', ParseUUIDPipe) guid: string, @Request() req: any): Promise<ResponseDto<RoleResponseDto>> {
    return ResponseDto.success(await this.roleService.findOne(req.user.organizationId, guid));
  }

  @Put(':guid')
  @Roles(...WRITERS)
  @ApiOperation({ summary: 'Update a role (built-in roles: description and remarks only)' })
  @ApiParam({ name: 'guid', description: 'Role guid (unique)' })
  @ApiBody({ type: UpdateRoleDto })
  @ApiResponse({ status: 200, type: RoleResponseDto })
  @ApiResponse({ status: 403, description: 'Built-in role: name, type or status change' })
  @ApiResponse({ status: 409, description: 'Name taken, or the type changes while users have the role' })
  async update(@Param('guid', ParseUUIDPipe) guid: string, @Body() dto: UpdateRoleDto, @Request() req: any): Promise<ResponseDto<RoleResponseDto>> {
    return ResponseDto.updated(await this.roleService.update(req.user.organizationId, guid, dto, req.user.email), 'Role updated successfully');
  }

  @Delete(':guid')
  @Roles(...WRITERS)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Soft-delete a role (refused while users have it)' })
  @ApiParam({ name: 'guid', description: 'Role guid (unique)' })
  @ApiResponse({ status: 200, description: 'Role deleted' })
  @ApiResponse({ status: 409, description: 'Role assigned to users' })
  async remove(@Param('guid', ParseUUIDPipe) guid: string, @Request() req: any): Promise<ResponseDto<null>> {
    await this.roleService.remove(req.user.organizationId, guid, req.user.email);
    return ResponseDto.deleted('Role deleted successfully');
  }
}
