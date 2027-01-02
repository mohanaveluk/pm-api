import {
  BadRequestException, Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe,
  Optional, Patch, Post, Put, Query, Request, StreamableFile, UploadedFile, UseGuards, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiParam, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { memoryStorage } from 'multer';
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';
import { RolesGuard } from 'src/common/guards/roles.guard';
import { Roles } from 'src/common/decorators/roles.decorator';
import { ResponseDto } from 'src/common/dto/response.dto';
import { ActiveProject, ProjectScoped } from '../project-context/project-context.guard';
import { ActiveProjectContext, ProjectContextService } from '../project-context/project-context.service';
import { RfqService } from './rfq.service';
import { buildMaterialListTemplate, parseMaterialList } from './rfq-material-list.parser';
import { RfqActor } from './rfq-access.service';
import { RfqVendorResponseService } from './rfq-vendor-response.service';
import { RfqShareService } from './rfq-share.service';
import { RfqAccessAuditService, accessContextOf } from '../rfq-access-audit/rfq-access-audit.service';
import { RfqAccessEvent } from '../rfq-access-audit/rfq-access-audit.enums';
import { RFQ_BUYER_ROLES, RFQ_READER_ROLES, RFQ_VENDOR_ROLE, RfqBidType } from './enums/rfq.enums';
import {
  CreateRfqDto, ExtendRfqBidClosingDto, RfqAcknowledgementDto, RfqMaterialOptionsQueryDto, RfqQueryDto, RfqRequisitionContentQueryDto, RfqRequisitionOptionsQueryDto,
  RfqShareResponseDto, RfqVendorOptionsQueryDto, RfqVendorResponseDto, UpdateRfqDto, UpdateRfqStatusDto,
} from './dto/rfq-request.dto';
import {
  RfqAcknowledgementFormDto, RfqDefaultsDto, RfqListResponseDto, RfqMaterialOptionListDto, RfqRequisitionContentDto, RfqRequisitionOptionDto,
  RfqResponseDto, RfqRevisionHistoryDto, RfqShareRecipientOptionDto, RfqShareResultDto, RfqVendorDocumentDto,
  RfqVendorEntryDto, RfqVendorOptionDto, RfqVendorSummaryDto,
} from './dto/rfq-response.dto';

const BUYERS = RFQ_BUYER_ROLES;
const VENDORS = RFQ_VENDOR_ROLE;
// Readers plus vendor accounts (the services limit a vendor to its own invitations).
const VIEWERS = [...RFQ_READER_ROLES, ...RFQ_VENDOR_ROLE];

const actorOf = (req: any): RfqActor => ({
  userId: req.user.userId,
  email: req.user.email,
  name: [req.user.firstName, req.user.lastName].filter(Boolean).join(' ').trim() || req.user.email,
  role: req.user.role,
  isInternal: req.user.isInternal !== false,
});

const uploadFile = () => FileInterceptor('file', { storage: memoryStorage() });
const uploadBody = { schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } } };
const idParam = ApiParam({ name: 'id', format: 'uuid', description: 'An RFQ revision' });

@ApiTags('Requests for Quotation')
@ApiBearerAuth('JWT-auth')
// Company users work in their active project (X-Project-Id, validated on each call);
// vendors are unaffected — they see the RFQs issued to their vendor.
// Above UseGuards on purpose: class decorators apply bottom-up, so this runs after JwtAuthGuard / RolesGuard.
@ProjectScoped()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('rfqs')
export class RfqController {
  constructor(
    private readonly service: RfqService,
    private readonly vendorResponses: RfqVendorResponseService,
    private readonly shares: RfqShareService,
    private readonly projectContext: ProjectContextService,
    @Optional() private readonly audit?: RfqAccessAuditService,
  ) {}

  /** A company user's RFQ must belong to the active project (RECORD_IN_OTHER_PROJECT / 404 otherwise). */
  private async inProject(req: any, project: ActiveProjectContext | undefined, id: string): Promise<void> {
    if (!project) return; // vendors: the RFQ service decides
    const projectId = await this.service.projectIdOf(req.user.organizationId, id);
    await this.projectContext.assertRecordInProject(req.user, project, projectId, 'RFQ');
  }

  /** Audit row for a user-initiated read of an RFQ (sealed bids: whether prices were visible). */
  private async auditRead(req: any, rfq: RfqResponseDto, resourceType: 'RFQ' | 'RFQ_PDF'): Promise<void> {
    const vendor = req.user.isInternal === false && req.user.role === RFQ_VENDOR_ROLE;
    const pricesVisible = vendor || !(rfq.sealedVendorIds?.length ?? (rfq.bidsSealed ? 1 : 0));
    const eventType = resourceType === 'RFQ_PDF' ? RfqAccessEvent.RFQ_PDF_DOWNLOADED
      : rfq.sealedBid && rfq.status !== 'DRAFT' ? (pricesVisible ? RfqAccessEvent.PRICES_VIEWED : RfqAccessEvent.PRICES_RESTRICTED)
        : RfqAccessEvent.RFQ_OPENED;
    await this.audit?.record({
      organizationId: req.user.organizationId, eventType, rfqId: rfq.id, projectId: rfq.projectId ?? null,
      userId: req.user.userId, userType: vendor ? 'VENDOR' : req.user.isInternal === false ? 'EXTERNAL' : 'INTERNAL', userEmail: req.user.email,
      resourceType, resourceId: rfq.id, sealedBid: !!rfq.sealedBid,
      bidOpeningStatus: rfq.sealedBid ? (rfq.bidsSealed ? 'SEALED' : 'OPENED') : null, pricesVisible,
      ...accessContextOf(req),
    });
  }

  // ── Collection & editor sources (static routes before :id) ───────

  @Post()
  @Roles(...BUYERS)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Create an RFQ (Rev 0, draft)',
    description: 'The RFQ number defaults to the generated code. Items must belong to the selected approved requisitions and ' +
      'stay within each line\'s open quantity. `vendorIds` selects one or more vendors.',
  })
  @ApiBody({ type: CreateRfqDto })
  @ApiResponse({ status: 201, type: RfqResponseDto })
  async create(@Body() dto: CreateRfqDto, @Request() req: any, @ActiveProject() project?: ActiveProjectContext): Promise<ResponseDto<RfqResponseDto>> {
    dto.projectId = this.projectContext.scopedProjectId(dto.projectId, project);
    return ResponseDto.created(await this.service.create(req.user.organizationId, dto, actorOf(req)), 'RFQ created successfully');
  }

  @Get()
  @Roles(...VIEWERS)
  @ApiOperation({ summary: 'List RFQs — one row per RFQ (its latest revision); a vendor sees the revisions issued to it' })
  @ApiResponse({ status: 200, type: RfqListResponseDto })
  async findAll(@Query() query: RfqQueryDto, @Request() req: any, @ActiveProject() project?: ActiveProjectContext): Promise<ResponseDto<RfqListResponseDto>> {
    if (project) query.projectId = project.projectId;
    return ResponseDto.success(await this.service.findAll(req.user.organizationId, query, actorOf(req)));
  }

  @Get('defaults')
  @Roles(...BUYERS)
  @ApiOperation({ summary: 'Defaults for a new RFQ (letter text, instructions, contact person)' })
  @ApiResponse({ status: 200, type: RfqDefaultsDto })
  async defaults(@Request() req: any, @ActiveProject() project?: ActiveProjectContext): Promise<ResponseDto<RfqDefaultsDto>> {
    // nextRfqNumber: the active project's next number (prefix + 7 digits).
    return ResponseDto.success(await this.service.defaults(actorOf(req), req.user.organizationId, project));
  }

  @Post('material-list/parse')
  @Roles(...BUYERS)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Read an uploaded material list (.xlsx / .csv) into price-schedule lines (material source Upload File)',
    description: 'Header row: Sr# | Material Name | Unit | RFQ Quantity (Item Code / Description / UOM / Quantity also read). Nothing is saved — the lines are returned for the buyer to review.',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody(uploadBody)
  @UseInterceptors(uploadFile())
  async parseMaterialList(@UploadedFile() file: Express.Multer.File) {
    return ResponseDto.success(await parseMaterialList(file));
  }

  @Get('material-list/template')
  @Roles(...BUYERS)
  @ApiOperation({ summary: 'The material list template (.xlsx): Sr# | Material Name | Unit | RFQ Quantity' })
  @ApiResponse({ status: 200, description: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  async materialListTemplate(@Request() req: any): Promise<StreamableFile> {
    const buffer = await buildMaterialListTemplate();
    req.res?.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
    return new StreamableFile(buffer, {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      disposition: 'attachment; filename="RFQ-Material-List-Template.xlsx"', length: buffer.length,
    });
  }

  @Get('requisition-options')
  @Roles(...BUYERS)
  @ApiOperation({ summary: 'Approved material requisitions an RFQ can be raised from' })
  @ApiResponse({ status: 200, type: [RfqRequisitionOptionDto] })
  async requisitionOptions(@Query() query: RfqRequisitionOptionsQueryDto, @Request() req: any, @ActiveProject() project?: ActiveProjectContext): Promise<ResponseDto<RfqRequisitionOptionDto[]>> {
    if (project) query.projectId = project.projectId;
    return ResponseDto.success(await this.service.requisitionOptions(req.user.organizationId, query, actorOf(req)));
  }

  @Get('requisition-content')
  @Roles(...BUYERS)
  @ApiOperation({ summary: 'Lines (with open quantity), compliance items, deviations and documents of the given requisitions' })
  @ApiResponse({ status: 200, type: RfqRequisitionContentDto })
  async requisitionContent(@Query() query: RfqRequisitionContentQueryDto, @Request() req: any, @ActiveProject() project?: ActiveProjectContext): Promise<ResponseDto<RfqRequisitionContentDto>> {
    return ResponseDto.success(await this.service.requisitionContent(req.user.organizationId, query, actorOf(req), project?.projectId));
  }

  @Get('material-options')
  @Roles(...BUYERS)
  @ApiOperation({ summary: 'Material Master rows for the price schedule — search by code, description, group, commodity, manufacturer (paged)' })
  @ApiResponse({ status: 200, type: RfqMaterialOptionListDto })
  async materialOptions(@Query() query: RfqMaterialOptionsQueryDto, @Request() req: any): Promise<ResponseDto<RfqMaterialOptionListDto>> {
    return ResponseDto.success(await this.service.materialOptions(req.user.organizationId, query, actorOf(req)));
  }

  @Get('vendor-options')
  @Roles(...BUYERS)
  @ApiOperation({ summary: 'Active vendors an RFQ can be sent to, with their primary address (for the vendor table)' })
  @ApiResponse({ status: 200, type: [RfqVendorOptionDto] })
  async vendorOptions(@Query() query: RfqVendorOptionsQueryDto, @Request() req: any): Promise<ResponseDto<RfqVendorOptionDto[]>> {
    return ResponseDto.success(await this.service.vendorOptions(req.user.organizationId, query, actorOf(req)));
  }

  @Get('vendor/summary')
  @Roles(...VENDORS)
  @ApiOperation({ summary: 'Vendor: my RFQs by stage (awaiting acknowledgement, acknowledged, responded)' })
  @ApiResponse({ status: 200, type: RfqVendorSummaryDto })
  async vendorSummary(@Request() req: any): Promise<ResponseDto<RfqVendorSummaryDto>> {
    return ResponseDto.success(await this.vendorResponses.vendorSummary(req.user.organizationId, actorOf(req)));
  }

  @Post('documents/upload')
  @Roles(...VIEWERS)
  @ApiOperation({ summary: 'Upload an RFQ document and get its URL' })
  @ApiConsumes('multipart/form-data')
  @ApiBody(uploadBody)
  @UseInterceptors(uploadFile())
  async uploadDocument(@Request() req: any, @UploadedFile() file: Express.Multer.File) {
    if (!file) throw new BadRequestException('No file provided');
    return this.service.uploadDocument(req.user.organizationId, file);
  }

  // ── One revision ─────────────────────────────────────────────────

  @Get(':id')
  @Roles(...VIEWERS)
  @idParam
  @ApiOperation({ summary: 'Get an RFQ revision: the package, its vendors and the responses the caller may see, history and permissions' })
  @ApiResponse({ status: 200, type: RfqResponseDto })
  async findOne(@Param('id', ParseUUIDPipe) id: string, @ActiveProject() project: ActiveProjectContext | undefined, @Request() req: any): Promise<ResponseDto<RfqResponseDto>> {
    await this.inProject(req, project, id);
    const rfq = await this.service.findOne(req.user.organizationId, id, actorOf(req));
    await this.auditRead(req, rfq, 'RFQ');
    return ResponseDto.success(rfq);
  }

  @Get(':id/revisions')
  @Roles(...RFQ_READER_ROLES)
  @idParam
  @ApiOperation({ summary: 'Revision History: every revision of the RFQ this revision belongs to, newest first' })
  @ApiResponse({ status: 200, type: RfqRevisionHistoryDto })
  async revisions(@Param('id', ParseUUIDPipe) id: string, @ActiveProject() project: ActiveProjectContext | undefined, @Request() req: any): Promise<ResponseDto<RfqRevisionHistoryDto>> {
    await this.inProject(req, project, id);
    return ResponseDto.success(await this.service.revisionHistory(req.user.organizationId, id, actorOf(req)));
  }

  @Post(':id/revisions')
  @Roles(...BUYERS)
  @HttpCode(HttpStatus.CREATED)
  @idParam
  @ApiOperation({
    summary: 'New Version: create the next revision (draft) from the latest issued revision',
    description: 'Copies the package, items, compliance requirements, documents and vendors. The RFQ number stays; the revision number ' +
      'goes up by one. Older revisions become read-only once the new one is issued.',
  })
  @ApiResponse({ status: 201, type: RfqResponseDto })
  @ApiResponse({ status: 409, description: 'Not the latest revision, or the latest is still a draft' })
  async createRevision(@Param('id', ParseUUIDPipe) id: string, @ActiveProject() project: ActiveProjectContext | undefined, @Request() req: any): Promise<ResponseDto<RfqResponseDto>> {
    await this.inProject(req, project, id);
    return ResponseDto.created(await this.service.createRevision(req.user.organizationId, id, actorOf(req)), 'New version created');
  }

  @Get(':id/pdf')
  @Roles(...VIEWERS)
  @idParam
  @ApiOperation({ summary: 'Download the RFQ revision as a PDF (issued and later); a vendor gets its own response only' })
  @ApiResponse({ status: 200, description: 'application/pdf' })
  @ApiResponse({ status: 409, description: 'The RFQ is still a draft' })
  @ApiQuery({ name: 'vendor', required: false, description: 'rfq_vendors id: the copy for this vendor only (company users)' })
  @ApiQuery({ name: 'withResponse', required: false, description: 'With the vendor copy: include its response (default true)' })
  @ApiQuery({ name: 'content', required: false, enum: ['full', 'quotation'], description: 'full (default): the RFQ package and the quotation(s); quotation: the vendor quotation only' })
  @ApiQuery({ name: 'part', required: false, enum: ['technical', 'commercial'], description: 'Two-part RFQs only: just the Technical Bid (no prices) or the Commercial Bid of the submission' })
  async pdf(
    @Param('id', ParseUUIDPipe) id: string, @ActiveProject() project: ActiveProjectContext | undefined, @Request() req: any,
    @Query('vendor', new ParseUUIDPipe({ optional: true })) vendor?: string, @Query('withResponse') withResponse?: string,
    @Query('content') content?: string, @Query('part') part?: string,
  ): Promise<StreamableFile> {
    await this.inProject(req, project, id);
    if (content !== undefined && content !== 'full' && content !== 'quotation') throw new BadRequestException('content must be full or quotation');
    if (part !== undefined && part !== 'technical' && part !== 'commercial') throw new BadRequestException('part must be technical or commercial');
    const { fileName, buffer, rfq } = await this.service.pdf(req.user.organizationId, id, actorOf(req), {
      rfqVendorId: vendor ?? null, withResponse: withResponse !== 'false', content: content as 'full' | 'quotation' | undefined,
      part: part === 'technical' ? RfqBidType.TECHNICAL : part === 'commercial' ? RfqBidType.COMMERCIAL : null,
    });
    await this.auditRead(req, rfq, 'RFQ_PDF');
    req.res?.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
    return new StreamableFile(buffer, { type: 'application/pdf', disposition: `attachment; filename="${fileName}"`, length: buffer.length });
  }

  @Put(':id')
  @Roles(...BUYERS)
  @idParam
  @ApiOperation({ summary: 'Update the latest revision (a draft fully; an issued one until its bid closing date — the vendors are emailed what changed)' })
  @ApiBody({ type: UpdateRfqDto })
  @ApiResponse({ status: 200, type: RfqResponseDto })
  async update(@Param('id', ParseUUIDPipe) id: string, @ActiveProject() project: ActiveProjectContext | undefined, @Body() dto: UpdateRfqDto, @Request() req: any): Promise<ResponseDto<RfqResponseDto>> {
    await this.inProject(req, project, id);
    if (dto.projectId !== undefined) dto.projectId = this.projectContext.scopedProjectId(dto.projectId, project);
    return ResponseDto.updated(await this.service.update(req.user.organizationId, id, dto, actorOf(req)), 'RFQ updated successfully');
  }

  @Post(':id/issue')
  @Roles(...BUYERS)
  @HttpCode(HttpStatus.OK)
  @idParam
  @ApiOperation({ summary: 'Issue a draft revision: each selected vendor is emailed separately (delivery tracked per vendor)' })
  @ApiResponse({ status: 200, type: RfqResponseDto })
  async issue(@Param('id', ParseUUIDPipe) id: string, @ActiveProject() project: ActiveProjectContext | undefined, @Request() req: any): Promise<ResponseDto<RfqResponseDto>> {
    await this.inProject(req, project, id);
    return ResponseDto.success(await this.service.issue(req.user.organizationId, id, actorOf(req)), 'RFQ issued to the vendors');
  }

  @Post(':id/bid-closing-date')
  @Roles(...BUYERS)
  @HttpCode(HttpStatus.OK)
  @idParam
  @ApiOperation({ summary: 'Extend the bid closing date of the issued revision (until the bids are opened); every vendor is emailed' })
  @ApiBody({ type: ExtendRfqBidClosingDto })
  @ApiResponse({ status: 200, type: RfqResponseDto })
  async extendBidClosing(
    @Param('id', ParseUUIDPipe) id: string, @ActiveProject() project: ActiveProjectContext | undefined, @Body() dto: ExtendRfqBidClosingDto, @Request() req: any,
  ): Promise<ResponseDto<RfqResponseDto>> {
    await this.inProject(req, project, id);
    return ResponseDto.updated(await this.service.extendBidClosing(req.user.organizationId, id, dto, actorOf(req)), 'Bid closing date extended — the vendors have been emailed');
  }

  @Post(':id/vendors/:rfqVendorId/resend')
  @Roles(...BUYERS)
  @HttpCode(HttpStatus.OK)
  @idParam
  @ApiParam({ name: 'rfqVendorId', format: 'uuid' })
  @ApiOperation({ summary: 'Send the RFQ email to one vendor again' })
  @ApiResponse({ status: 200, type: RfqVendorEntryDto })
  async resend(
    @Param('id', ParseUUIDPipe) id: string, @ActiveProject() project: ActiveProjectContext | undefined, @Param('rfqVendorId', ParseUUIDPipe) rfqVendorId: string, @Request() req: any,
  ): Promise<ResponseDto<RfqVendorEntryDto>> {
    await this.inProject(req, project, id);
    const entry = await this.service.resendVendorEmail(req.user.organizationId, id, rfqVendorId, actorOf(req));
    return ResponseDto.success(entry, entry.emailStatus === 'SENT' ? `RFQ sent to ${entry.vendorName}` : `The email to ${entry.vendorName} failed`);
  }

  @Get(':id/share-recipients')
  @Roles(...BUYERS)
  @idParam
  @ApiOperation({ summary: 'Material requisition users a vendor response can be shared with (requesters, reviewers, approvers)' })
  @ApiResponse({ status: 200, type: [RfqShareRecipientOptionDto] })
  async shareRecipients(@Param('id', ParseUUIDPipe) id: string, @ActiveProject() project: ActiveProjectContext | undefined, @Request() req: any): Promise<ResponseDto<RfqShareRecipientOptionDto[]>> {
    await this.inProject(req, project, id);
    return ResponseDto.success(await this.shares.recipients(req.user.organizationId, id, actorOf(req)));
  }

  @Post(':id/vendors/:rfqVendorId/share')
  @Roles(...BUYERS)
  @HttpCode(HttpStatus.OK)
  @idParam
  @ApiParam({ name: 'rfqVendorId', format: 'uuid' })
  @ApiOperation({
    summary: 'Share a vendor response with material requisition users (one email each)',
    description: 'Prices are left out unless includePrices is true — enforced here, not only in the screen. Every share is recorded.',
  })
  @ApiBody({ type: RfqShareResponseDto })
  @ApiResponse({ status: 200, type: RfqShareResultDto })
  async share(
    @Param('id', ParseUUIDPipe) id: string, @ActiveProject() project: ActiveProjectContext | undefined, @Param('rfqVendorId', ParseUUIDPipe) rfqVendorId: string,
    @Body() dto: RfqShareResponseDto, @Request() req: any,
  ): Promise<ResponseDto<RfqShareResultDto>> {
    await this.inProject(req, project, id);
    const result = await this.shares.share(req.user.organizationId, id, rfqVendorId, dto, actorOf(req));
    const message = result.failed.length
      ? `Shared with ${result.sent.length}; ${result.failed.length} email(s) failed`
      : `Response shared with ${result.sent.length} user${result.sent.length === 1 ? '' : 's'}`;
    return ResponseDto.success(result, message);
  }

  @Patch(':id/status')
  @Roles(...BUYERS)
  @idParam
  @ApiOperation({ summary: 'Complete, approve or cancel the latest revision' })
  @ApiBody({ type: UpdateRfqStatusDto })
  @ApiResponse({ status: 200, type: RfqResponseDto })
  async changeStatus(@Param('id', ParseUUIDPipe) id: string, @ActiveProject() project: ActiveProjectContext | undefined, @Body() dto: UpdateRfqStatusDto, @Request() req: any): Promise<ResponseDto<RfqResponseDto>> {
    await this.inProject(req, project, id);
    return ResponseDto.updated(await this.service.changeStatus(req.user.organizationId, id, dto, actorOf(req)), 'RFQ status updated');
  }

  @Delete(':id')
  @Roles(...BUYERS)
  @idParam
  @ApiOperation({ summary: 'Delete a draft revision (a draft New Version returns the RFQ to the previous revision)' })
  async remove(@Param('id', ParseUUIDPipe) id: string, @ActiveProject() project: ActiveProjectContext | undefined, @Request() req: any): Promise<ResponseDto<null>> {
    await this.inProject(req, project, id);
    await this.service.remove(req.user.organizationId, id, actorOf(req));
    return ResponseDto.deleted('RFQ deleted successfully');
  }

  // ── Vendor ───────────────────────────────────────────────────────

  @Get(':id/vendor-documents')
  @Roles(...VENDORS)
  @idParam
  @ApiOperation({ summary: 'Vendor: my Vendor Master documents (always included in my response)' })
  @ApiResponse({ status: 200, type: [RfqVendorDocumentDto] })
  async vendorDocuments(@Param('id', ParseUUIDPipe) id: string, @ActiveProject() project: ActiveProjectContext | undefined, @Request() req: any): Promise<ResponseDto<RfqVendorDocumentDto[]>> {
    await this.inProject(req, project, id);
    return ResponseDto.success(await this.vendorResponses.vendorDocuments(req.user.organizationId, id, actorOf(req)));
  }

  @Get(':id/acknowledgement')
  @Roles(...VENDORS)
  @idParam
  @ApiOperation({ summary: 'Vendor: the RFQ Acknowledgement Form (the RFQ, my defaults and any acknowledgement given)' })
  @ApiResponse({ status: 200, type: RfqAcknowledgementFormDto })
  async acknowledgementForm(@Param('id', ParseUUIDPipe) id: string, @ActiveProject() project: ActiveProjectContext | undefined, @Request() req: any): Promise<ResponseDto<RfqAcknowledgementFormDto>> {
    await this.inProject(req, project, id);
    return ResponseDto.success(await this.vendorResponses.acknowledgementForm(req.user.organizationId, id, actorOf(req)));
  }

  @Post(':id/acknowledge')
  @Roles(...VENDORS)
  @HttpCode(HttpStatus.OK)
  @idParam
  @ApiOperation({ summary: 'Vendor: submit the RFQ Acknowledgement Form (participate & quote → Acknowledged; otherwise Declined)' })
  @ApiBody({ type: RfqAcknowledgementDto })
  @ApiResponse({ status: 200, type: RfqAcknowledgementFormDto })
  async acknowledge(
    @Param('id', ParseUUIDPipe) id: string, @ActiveProject() project: ActiveProjectContext | undefined, @Body() dto: RfqAcknowledgementDto, @Request() req: any,
  ): Promise<ResponseDto<RfqAcknowledgementFormDto>> {
    await this.inProject(req, project, id);
    const form = await this.vendorResponses.acknowledge(req.user.organizationId, id, dto, actorOf(req));
    return ResponseDto.success(form, form.vendorStatus === 'DECLINED' ? 'RFQ declined' : 'RFQ acknowledged');
  }

  @Put(':id/vendor-response')
  @Roles(...VENDORS)
  @idParam
  @ApiOperation({
    summary: 'Vendor: save my response (prices / No Bid, other charges, checklist, compliance, deviations, documents)',
    description: 'With `submit: true` the response is submitted and the buyer is emailed.',
  })
  @ApiBody({ type: RfqVendorResponseDto })
  @ApiResponse({ status: 200, type: RfqResponseDto })
  async vendorResponse(
    @Param('id', ParseUUIDPipe) id: string, @ActiveProject() project: ActiveProjectContext | undefined, @Body() dto: RfqVendorResponseDto, @Request() req: any,
  ): Promise<ResponseDto<RfqResponseDto>> {
    await this.inProject(req, project, id);
    const saved = await this.vendorResponses.saveResponse(req.user.organizationId, id, dto, actorOf(req));
    return ResponseDto.updated(saved, dto.submit ? 'Response submitted' : 'Response saved');
  }
}
