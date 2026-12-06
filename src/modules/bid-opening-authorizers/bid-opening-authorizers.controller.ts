import {
  Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Put, Query, Request, UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';
import { RolesGuard } from 'src/common/guards/roles.guard';
import { Roles } from 'src/common/decorators/roles.decorator';
import { InternalOnly } from 'src/common/decorators/internal-only.decorator';
import { ResponseDto } from 'src/common/dto/response.dto';
import { ActiveProject, ProjectScoped } from '../project-context/project-context.guard';
import { ActiveProjectContext, ProjectContextService } from '../project-context/project-context.service';
import { RFQ_BUYER_ROLES } from '../request-for-quotation/enums/rfq.enums';
import { BidOpeningAuthorizersService, AuthorizerActor } from './bid-opening-authorizers.service';
import {
  BID_OPENING_STAGES, BidOpeningListQuery, BidOpeningSessionService, BidOpeningSessionDto, BidOpeningStage, SessionActor,
} from './bid-opening-session.service';
import { BidOpeningPasswordService, BidPasswordStatusDto, PasswordActor } from './bid-opening-password.service';
import { accessContextOf } from '../rfq-access-audit/rfq-access-audit.service';
import { BID_OPENING_ADMIN_ROLES, PASSWORD_PATTERN, PASSWORD_RULE_TEXT } from './enums/bid-opening.enums';
import {
  AuthorizationListResponseDto, AuthorizationProjectOptionDto, AuthorizationQueryDto, AuthorizationResponseDto,
  AuthorizationStatusDto, AuthorizedUsersDto, CreateAuthorizationDto, EligibleUsersDto, SearchQueryDto, UpdateAuthorizationDto,
} from './dto/bid-opening-authorizers.dto';
import { IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

const actorOf = (req: any): AuthorizerActor & SessionActor => ({
  userId: req.user.userId,
  email: req.user.email,
  name: [req.user.firstName, req.user.lastName].filter(Boolean).join(' ').trim() || req.user.email,
  role: req.user.role,
  isInternal: req.user.isInternal !== false,
});

/**
 * Bid Opening Authorizers — administrators only, company accounts only
 * (external accounts get 403 whatever their role).
 */
@ApiTags('Bid Opening Authorizers')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard, RolesGuard)
@InternalOnly()
@Roles(...BID_OPENING_ADMIN_ROLES)
@Controller('bid-opening-authorizers')
export class BidOpeningAuthorizersController {
  constructor(private readonly service: BidOpeningAuthorizersService) {}

  @Get()
  @ApiOperation({ summary: 'List project authorizations (search, client, user type, status, paging, sorting)' })
  @ApiResponse({ status: 200, type: AuthorizationListResponseDto })
  async findAll(@Query() query: AuthorizationQueryDto, @Request() req: any) {
    return ResponseDto.success(await this.service.findAll(req.user.organizationId, query));
  }

  @Get('project-options')
  @ApiOperation({ summary: 'Assignable projects for the drawer (flagged when already authorized)' })
  @ApiResponse({ status: 200, type: [AuthorizationProjectOptionDto] })
  async projectOptions(@Query() query: SearchQueryDto, @Request() req: any) {
    return ResponseDto.success(await this.service.projectOptions(req.user.organizationId, query.search));
  }

  @Get('eligible-users')
  @ApiOperation({ summary: 'Active internal users and existing external authorized accounts' })
  @ApiResponse({ status: 200, type: EligibleUsersDto })
  async eligibleUsersAny(@Request() req: any) {
    return ResponseDto.success(await this.service.eligibleUsers(req.user.organizationId, null));
  }

  @Get('project/:projectId/eligible-users')
  @ApiOperation({ summary: 'Eligible users, flagged when already authorized on the project' })
  @ApiResponse({ status: 200, type: EligibleUsersDto })
  async eligibleUsers(@Param('projectId', ParseUUIDPipe) projectId: string, @Request() req: any) {
    return ResponseDto.success(await this.service.eligibleUsers(req.user.organizationId, projectId));
  }

  @Get('project/:projectId')
  @ApiOperation({ summary: 'The project\'s authorization and its users (null when none)' })
  async byProject(@Param('projectId', ParseUUIDPipe) projectId: string, @Request() req: any) {
    return ResponseDto.success(await this.service.findByProject(req.user.organizationId, projectId));
  }

  @Post('project/:projectId/users')
  @ApiOperation({ summary: 'Assign more users to the project (creates the authorization with defaults when there is none)' })
  @ApiResponse({ status: 201, type: AuthorizationResponseDto })
  async assignUsers(@Param('projectId', ParseUUIDPipe) projectId: string, @Body() dto: AuthorizedUsersDto, @Request() req: any) {
    return ResponseDto.created(await this.service.assignUsers(req.user.organizationId, projectId, dto, actorOf(req)), 'Users authorized');
  }

  @Get(':id')
  @ApiOperation({ summary: 'One authorization with its users' })
  @ApiResponse({ status: 200, type: AuthorizationResponseDto })
  async findOne(@Param('id', ParseUUIDPipe) id: string, @Request() req: any) {
    return ResponseDto.success(await this.service.findOne(req.user.organizationId, id));
  }

  @Post()
  @ApiOperation({ summary: 'Create the project\'s authorization: settings and users; emails the users (activation link for new external people)' })
  @ApiResponse({ status: 201, type: AuthorizationResponseDto })
  @ApiResponse({ status: 409, description: 'The project already has an authorization, or an email belongs to another account' })
  async create(@Body() dto: CreateAuthorizationDto, @Request() req: any) {
    return ResponseDto.created(await this.service.create(req.user.organizationId, dto, actorOf(req)), 'Bid opening authorizers assigned');
  }

  @Put(':id')
  @ApiOperation({ summary: 'Update settings and (when given) the complete user list — users left out are revoked' })
  @ApiResponse({ status: 200, type: AuthorizationResponseDto })
  async update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateAuthorizationDto, @Request() req: any) {
    return ResponseDto.updated(await this.service.update(req.user.organizationId, id, dto, actorOf(req)), 'Bid opening authorizers updated');
  }

  @Patch(':id/status')
  @ApiOperation({ summary: 'Activate / deactivate the authorization' })
  async changeStatus(@Param('id', ParseUUIDPipe) id: string, @Body() dto: AuthorizationStatusDto, @Request() req: any) {
    return ResponseDto.updated(await this.service.changeStatus(req.user.organizationId, id, dto.status, actorOf(req)), 'Status changed');
  }

  @Post(':id/users/:assignmentId/resend-invitation')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Email again: a new activation link (external, not activated) or the authorization notice' })
  async resend(@Param('id', ParseUUIDPipe) id: string, @Param('assignmentId', ParseUUIDPipe) assignmentId: string, @Request() req: any) {
    return ResponseDto.success(await this.service.resendInvitation(req.user.organizationId, id, assignmentId, actorOf(req)), 'Invitation sent');
  }

  @Delete(':id/users/:assignmentId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Revoke one user\'s authorization (kept in the history)' })
  async revoke(@Param('id', ParseUUIDPipe) id: string, @Param('assignmentId', ParseUUIDPipe) assignmentId: string, @Request() req: any) {
    return ResponseDto.success(await this.service.revokeUser(req.user.organizationId, id, assignmentId, actorOf(req)), 'Authorization revoked');
  }

  @Delete(':id')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Delete the authorization (soft); every user\'s authorization ends' })
  async remove(@Param('id', ParseUUIDPipe) id: string, @Request() req: any) {
    await this.service.remove(req.user.organizationId, id, actorOf(req));
    return ResponseDto.deleted('Bid opening authorization deleted');
  }
}

class AuthorizeBidOpeningDto {
  @ApiProperty({ description: 'Your Bid Opening Authorization Password (not the sign-in password)' })
  @IsString() @IsNotEmpty() @MaxLength(128)
  password: string;
}

class VerifyBidOtpDto {
  @ApiProperty({ example: '123456' })
  @IsString() @Matches(/^\d{6}$/, { message: 'Enter the 6-digit code' })
  code: string;
}

class SetBidPasswordDto {
  @ApiProperty({ description: 'Ticket returned by verify-otp (single use, short-lived)' })
  @IsString() @IsNotEmpty() @MaxLength(128)
  resetTicket: string;

  @ApiProperty({ description: PASSWORD_RULE_TEXT })
  @IsString() @Matches(PASSWORD_PATTERN, { message: `The password must have ${PASSWORD_RULE_TEXT}` })
  newPassword: string;
}

class BidOpeningListQueryDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) search?: string;
  @ApiPropertyOptional({ enum: [...BID_OPENING_STAGES, 'ALL'] }) @IsOptional() @IsIn([...BID_OPENING_STAGES, 'ALL']) stage?: BidOpeningStage | 'ALL';
  @ApiPropertyOptional({ example: '2026-12-01' }) @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) closingFrom?: string;
  @ApiPropertyOptional({ example: '2026-12-31' }) @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) closingTo?: string;
  @ApiPropertyOptional({ default: 1 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @ApiPropertyOptional({ default: 20 }) @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
  @ApiPropertyOptional({ enum: ['bidClosingDate', 'rfqNumber', 'projectName', 'stage'] })
  @IsOptional() @IsIn(['bidClosingDate', 'rfqNumber', 'projectName', 'stage']) sortBy?: BidOpeningListQuery['sortBy'];
  @ApiPropertyOptional({ enum: ['ASC', 'DESC'] }) @IsOptional() @IsIn(['ASC', 'DESC']) sortOrder?: 'ASC' | 'DESC';
}

const passwordActorOf = (req: any): PasswordActor => ({
  userId: req.user.userId,
  email: req.user.email,
  name: [req.user.firstName, req.user.lastName].filter(Boolean).join(' ').trim() || req.user.email,
  organizationId: req.user.organizationId,
  userType: req.user.isInternal === false ? 'EXTERNAL' : 'INTERNAL',
});

/**
 * Bid Opening — the screen of the authorized bid openers (internal staff and
 * external BidOpener accounts alike). No role list: who may see and authorize
 * an RFQ is decided by the project's bid-opening authorization, in the service.
 * Secrets (password, code, ticket) only travel in request bodies.
 */
@ApiTags('Bid Opening')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard)
@Controller('bid-opening')
export class BidOpeningController {
  constructor(
    private readonly sessions: BidOpeningSessionService,
    private readonly passwords: BidOpeningPasswordService,
    private readonly projectContext: ProjectContextService,
  ) {}

  /** A company user opens sealed bids of the active project only (external bid openers: their projects, as before). */
  private async inProject(req: any, project: ActiveProjectContext | undefined, rfqId: string): Promise<void> {
    if (!project) return;
    await this.projectContext.assertRecordInProject(req.user, project, await this.sessions.rfqProjectId(req.user.organizationId, rfqId), 'RFQ');
  }

  @Get()
  @ProjectScoped()
  @ApiOperation({ summary: 'Sealed-bid RFQs of the projects where you are an authorized bid opener (no prices); company users: the active project' })
  async list(@Query() query: BidOpeningListQueryDto, @Request() req: any, @ActiveProject() project?: ActiveProjectContext) {
    (query as BidOpeningListQuery).projectId = project?.projectId;
    return ResponseDto.success(await this.sessions.list(req.user.organizationId, actorOf(req), query));
  }

  @Get('password')
  @ApiOperation({ summary: 'Whether your Bid Opening Authorization Password is set / locked' })
  async passwordStatus(@Request() req: any): Promise<ResponseDto<BidPasswordStatusDto>> {
    return ResponseDto.success(await this.passwords.status(passwordActorOf(req)));
  }

  @Post('password/request-otp')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Email a 6-digit code to your own address (set or reset the Bid Opening Authorization Password)' })
  @ApiResponse({ status: 429, description: 'Wait before another code, or the hourly limit is reached' })
  async requestOtp(@Request() req: any) {
    return ResponseDto.success(await this.passwords.requestOtp(passwordActorOf(req), accessContextOf(req)), 'A verification code was sent to your email');
  }

  @Post('password/verify-otp')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Verify the code; returns a single-use ticket to set the password' })
  async verifyOtp(@Body() dto: VerifyBidOtpDto, @Request() req: any) {
    return ResponseDto.success(await this.passwords.verifyOtp(passwordActorOf(req), dto.code, accessContextOf(req)), 'Code verified');
  }

  @Post('password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Set the Bid Opening Authorization Password with a verified ticket' })
  async setPassword(@Body() dto: SetBidPasswordDto, @Request() req: any) {
    return ResponseDto.success(await this.passwords.setPassword(passwordActorOf(req), dto.resetTicket, dto.newPassword, accessContextOf(req)),
      'Bid Opening Authorization Password saved');
  }

  @Get(':rfqId')
  @ProjectScoped()
  @ApiOperation({ summary: 'One sealed-bid RFQ: authorization progress, the authorizers, your status (no prices)' })
  @ApiResponse({ status: 403, description: 'Not an authorized bid opener of the RFQ\'s project' })
  async detail(@Param('rfqId', ParseUUIDPipe) rfqId: string, @Request() req: any, @ActiveProject() project?: ActiveProjectContext) {
    await this.inProject(req, project, rfqId);
    return ResponseDto.success(await this.sessions.detail(req.user.organizationId, rfqId, actorOf(req), accessContextOf(req)));
  }

  @Post(':rfqId/authorize')
  @ProjectScoped()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Authorize the opening with your Bid Opening Authorization Password',
    description: 'Each eligible authorizer counts once. The authorization that completes the quorum releases the prices immediately.',
  })
  @ApiResponse({ status: 400, description: 'Wrong password' })
  @ApiResponse({ status: 403, description: 'Not an eligible authorizer, or the password is locked' })
  @ApiResponse({ status: 409, description: 'Bid closing date not passed, already authorized, already opened, or password not set' })
  async authorize(@Param('rfqId', ParseUUIDPipe) rfqId: string, @Body() dto: AuthorizeBidOpeningDto, @Request() req: any, @ActiveProject() project?: ActiveProjectContext) {
    await this.inProject(req, project, rfqId);
    const result = await this.sessions.authorize(req.user.organizationId, rfqId, dto.password, actorOf(req), accessContextOf(req));
    return ResponseDto.success(result, result.stage === 'OPENED' ? 'Quorum met — the bid prices are released' : 'Your authorization was recorded');
  }
}

/**
 * Sealed-bid opening sessions, buyer side: see the sessions of an RFQ and
 * cancel one in progress. Authorizing happens on the Bid Opening screen.
 */
@ApiTags('Bid Opening Sessions')
@ApiBearerAuth('JWT-auth')
// Above UseGuards on purpose: class decorators apply bottom-up, so this runs after JwtAuthGuard / RolesGuard.
@ProjectScoped()
@UseGuards(JwtAuthGuard, RolesGuard)
@InternalOnly()
@Roles(...RFQ_BUYER_ROLES)
@Controller('bid-opening-sessions')
export class BidOpeningSessionController {
  constructor(
    private readonly sessions: BidOpeningSessionService,
    private readonly projectContext: ProjectContextService,
  ) {}

  @Get('rfq/:rfqId')
  @ApiOperation({ summary: 'Opening sessions of an RFQ revision' })
  async forRfq(@Param('rfqId', ParseUUIDPipe) rfqId: string, @Request() req: any, @ActiveProject() project?: ActiveProjectContext): Promise<ResponseDto<BidOpeningSessionDto[]>> {
    await this.projectContext.assertRecordInProject(req.user, project, await this.sessions.rfqProjectId(req.user.organizationId, rfqId), 'RFQ');
    return ResponseDto.success(await this.sessions.forRfq(req.user.organizationId, rfqId));
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cancel a session in progress (the authorizations so far are dropped; the bids stay sealed)' })
  async cancel(@Param('id', ParseUUIDPipe) id: string, @Request() req: any, @ActiveProject() project?: ActiveProjectContext) {
    await this.projectContext.assertRecordInProject(req.user, project, await this.sessions.sessionProjectId(req.user.organizationId, id), 'bid opening session');
    return ResponseDto.success(await this.sessions.cancel(req.user.organizationId, id, actorOf(req), accessContextOf(req)), 'Opening session cancelled');
  }
}
