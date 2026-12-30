import { Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Query, Request, StreamableFile, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiParam, ApiResponse, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';
import { RolesGuard } from 'src/common/guards/roles.guard';
import { Roles } from 'src/common/decorators/roles.decorator';
import { ResponseDto } from 'src/common/dto/response.dto';
import { ActiveProject, ProjectScoped } from '../project-context/project-context.guard';
import { ActiveProjectContext, ProjectContextService } from '../project-context/project-context.service';
import { RFQ_BUYER_ROLES, RFQ_READER_ROLES } from './enums/rfq.enums';
import { RfqActor } from './rfq-access.service';
import { RfqService } from './rfq.service';
import { RfqBidService } from './rfq-bid.service';
import { BidListQueryDto, BidListResponseDto, BidRfqDetailDto } from './dto/rfq-bid.dto';

const actorOf = (req: any): RfqActor => ({
  userId: req.user.userId,
  email: req.user.email,
  name: [req.user.firstName, req.user.lastName].filter(Boolean).join(' ').trim() || req.user.email,
  role: req.user.role,
  isInternal: req.user.isInternal !== false,
});

/**
 * Bids — the company's view of the vendors' bid records, per RFQ and revision.
 * Company users only (no vendor role on any route); every RFQ is checked
 * against the active project on the server.
 */
@ApiTags('Bids')
@ApiBearerAuth('JWT-auth')
@ProjectScoped()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('bids')
export class RfqBidController {
  constructor(
    private readonly bids: RfqBidService,
    private readonly rfqs: RfqService,
    private readonly projectContext: ProjectContextService,
  ) {}

  private async inProject(req: any, project: ActiveProjectContext | undefined, rfqId: string): Promise<void> {
    if (!project) return;
    const projectId = await this.rfqs.projectIdOf(req.user.organizationId, rfqId);
    await this.projectContext.assertRecordInProject(req.user, project, projectId, 'RFQ');
  }

  @Get()
  @Roles(...RFQ_READER_ROLES)
  @ApiOperation({ summary: 'RFQs with bids — one row per RFQ (its latest issued revision), with the bid record counts' })
  @ApiResponse({ status: 200, type: BidListResponseDto })
  async list(@Query() query: BidListQueryDto, @Request() req: any, @ActiveProject() project?: ActiveProjectContext): Promise<ResponseDto<BidListResponseDto>> {
    query.projectId = project?.projectId;
    return ResponseDto.success(await this.bids.list(req.user.organizationId, query, actorOf(req)));
  }

  @Get('rfq/:rfqId')
  @Roles(...RFQ_READER_ROLES)
  @ApiParam({ name: 'rfqId', format: 'uuid', description: 'Any revision of the RFQ' })
  @ApiOperation({ summary: 'One RFQ: its revisions (newest first), each with its own bid records' })
  @ApiResponse({ status: 200, type: BidRfqDetailDto })
  async detail(
    @Param('rfqId', ParseUUIDPipe) rfqId: string, @Request() req: any, @ActiveProject() project?: ActiveProjectContext,
  ): Promise<ResponseDto<BidRfqDetailDto>> {
    await this.inProject(req, project, rfqId);
    return ResponseDto.success(await this.bids.detail(req.user.organizationId, rfqId, actorOf(req)));
  }

  @Post(':id/send-for-evaluation')
  @Roles(...RFQ_BUYER_ROLES)
  @HttpCode(HttpStatus.OK)
  @ApiParam({ name: 'id', format: 'uuid', description: 'A bid record' })
  @ApiOperation({ summary: 'Send a bid for evaluation (Technical / Budgetary at once; Commercial when not sealed or once the Bid Opening released it)' })
  @ApiResponse({ status: 200, type: BidRfqDetailDto })
  @ApiResponse({ status: 403, description: 'A sealed commercial bid before the Bid Opening' })
  @ApiResponse({ status: 409, description: 'Already sent, or the revision is superseded / cancelled' })
  async sendForEvaluation(
    @Param('id', ParseUUIDPipe) id: string, @Request() req: any, @ActiveProject() project?: ActiveProjectContext,
  ): Promise<ResponseDto<BidRfqDetailDto>> {
    await this.inProject(req, project, await this.bids.rfqIdOf(req.user.organizationId, id));
    return ResponseDto.success(await this.bids.sendForEvaluation(req.user.organizationId, id, actorOf(req)), 'Bid sent for evaluation');
  }

  @Get(':id/pdf')
  @Roles(...RFQ_READER_ROLES)
  @ApiParam({ name: 'id', format: 'uuid', description: 'A bid record' })
  @ApiOperation({ summary: 'The bid as a PDF: the RFQ details and only this vendor\'s submission for this bid type (Technical: no prices)' })
  @ApiResponse({ status: 200, description: 'application/pdf' })
  @ApiResponse({ status: 403, description: 'A sealed commercial bid before the Bid Opening' })
  async pdf(@Param('id', ParseUUIDPipe) id: string, @Request() req: any, @ActiveProject() project?: ActiveProjectContext): Promise<StreamableFile> {
    await this.inProject(req, project, await this.bids.rfqIdOf(req.user.organizationId, id));
    const { fileName, buffer } = await this.bids.pdf(req.user.organizationId, id, actorOf(req));
    req.res?.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
    return new StreamableFile(buffer, { type: 'application/pdf', disposition: `attachment; filename="${fileName}"`, length: buffer.length });
  }
}
