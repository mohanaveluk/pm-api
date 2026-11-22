import {
  BadRequestException, Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe,
  Patch, Post, Put, Query, Request, StreamableFile, UploadedFile, UseGuards, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiParam, ApiResponse, ApiTags } from '@nestjs/swagger';
import { memoryStorage } from 'multer';
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';
import { RolesGuard } from 'src/common/guards/roles.guard';
import { Roles } from 'src/common/decorators/roles.decorator';
import { ResponseDto } from 'src/common/dto/response.dto';
import { RfqService } from './rfq.service';
import { RfqActor } from './rfq-access.service';
import { RfqVendorResponseService } from './rfq-vendor-response.service';
import { RfqShareService } from './rfq-share.service';
import { RFQ_BUYER_ROLES, RFQ_READER_ROLES, RFQ_VENDOR_ROLE } from './enums/rfq.enums';
import {
  CreateRfqDto, RfqAcknowledgementDto, RfqMaterialOptionsQueryDto, RfqQueryDto, RfqRequisitionContentQueryDto, RfqRequisitionOptionsQueryDto,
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
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('rfqs')
export class RfqController {
  constructor(
    private readonly service: RfqService,
    private readonly vendorResponses: RfqVendorResponseService,
    private readonly shares: RfqShareService,
  ) {}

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
  async create(@Body() dto: CreateRfqDto, @Request() req: any): Promise<ResponseDto<RfqResponseDto>> {
    return ResponseDto.created(await this.service.create(req.user.organizationId, dto, actorOf(req)), 'RFQ created successfully');
  }

  @Get()
  @Roles(...VIEWERS)
  @ApiOperation({ summary: 'List RFQs — one row per RFQ (its latest revision); a vendor sees the revisions issued to it' })
  @ApiResponse({ status: 200, type: RfqListResponseDto })
  async findAll(@Query() query: RfqQueryDto, @Request() req: any): Promise<ResponseDto<RfqListResponseDto>> {
    return ResponseDto.success(await this.service.findAll(req.user.organizationId, query, actorOf(req)));
  }

  @Get('defaults')
  @Roles(...BUYERS)
  @ApiOperation({ summary: 'Defaults for a new RFQ (letter text, instructions, contact person)' })
  @ApiResponse({ status: 200, type: RfqDefaultsDto })
  async defaults(@Request() req: any): Promise<ResponseDto<RfqDefaultsDto>> {
    return ResponseDto.success(await this.service.defaults(actorOf(req), req.user.organizationId));
  }

  @Get('requisition-options')
  @Roles(...BUYERS)
  @ApiOperation({ summary: 'Approved material requisitions an RFQ can be raised from' })
  @ApiResponse({ status: 200, type: [RfqRequisitionOptionDto] })
  async requisitionOptions(@Query() query: RfqRequisitionOptionsQueryDto, @Request() req: any): Promise<ResponseDto<RfqRequisitionOptionDto[]>> {
    return ResponseDto.success(await this.service.requisitionOptions(req.user.organizationId, query, actorOf(req)));
  }

  @Get('requisition-content')
  @Roles(...BUYERS)
  @ApiOperation({ summary: 'Lines (with open quantity), compliance items, deviations and documents of the given requisitions' })
  @ApiResponse({ status: 200, type: RfqRequisitionContentDto })
  async requisitionContent(@Query() query: RfqRequisitionContentQueryDto, @Request() req: any): Promise<ResponseDto<RfqRequisitionContentDto>> {
    return ResponseDto.success(await this.service.requisitionContent(req.user.organizationId, query, actorOf(req)));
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
  async findOne(@Param('id', ParseUUIDPipe) id: string, @Request() req: any): Promise<ResponseDto<RfqResponseDto>> {
    return ResponseDto.success(await this.service.findOne(req.user.organizationId, id, actorOf(req)));
  }

  @Get(':id/revisions')
  @Roles(...RFQ_READER_ROLES)
  @idParam
  @ApiOperation({ summary: 'Revision History: every revision of the RFQ this revision belongs to, newest first' })
  @ApiResponse({ status: 200, type: RfqRevisionHistoryDto })
  async revisions(@Param('id', ParseUUIDPipe) id: string, @Request() req: any): Promise<ResponseDto<RfqRevisionHistoryDto>> {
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
  async createRevision(@Param('id', ParseUUIDPipe) id: string, @Request() req: any): Promise<ResponseDto<RfqResponseDto>> {
    return ResponseDto.created(await this.service.createRevision(req.user.organizationId, id, actorOf(req)), 'New version created');
  }

  @Get(':id/pdf')
  @Roles(...VIEWERS)
  @idParam
  @ApiOperation({ summary: 'Download the RFQ revision as a PDF (issued and later); a vendor gets its own response only' })
  @ApiResponse({ status: 200, description: 'application/pdf' })
  @ApiResponse({ status: 409, description: 'The RFQ is still a draft' })
  async pdf(@Param('id', ParseUUIDPipe) id: string, @Request() req: any): Promise<StreamableFile> {
    const { fileName, buffer } = await this.service.pdf(req.user.organizationId, id, actorOf(req));
    req.res?.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
    return new StreamableFile(buffer, { type: 'application/pdf', disposition: `attachment; filename="${fileName}"`, length: buffer.length });
  }

  @Put(':id')
  @Roles(...BUYERS)
  @idParam
  @ApiOperation({ summary: 'Update the latest revision (a draft fully; once issued only its compliance requirements)' })
  @ApiBody({ type: UpdateRfqDto })
  @ApiResponse({ status: 200, type: RfqResponseDto })
  async update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateRfqDto, @Request() req: any): Promise<ResponseDto<RfqResponseDto>> {
    return ResponseDto.updated(await this.service.update(req.user.organizationId, id, dto, actorOf(req)), 'RFQ updated successfully');
  }

  @Post(':id/issue')
  @Roles(...BUYERS)
  @HttpCode(HttpStatus.OK)
  @idParam
  @ApiOperation({ summary: 'Issue a draft revision: each selected vendor is emailed separately (delivery tracked per vendor)' })
  @ApiResponse({ status: 200, type: RfqResponseDto })
  async issue(@Param('id', ParseUUIDPipe) id: string, @Request() req: any): Promise<ResponseDto<RfqResponseDto>> {
    return ResponseDto.success(await this.service.issue(req.user.organizationId, id, actorOf(req)), 'RFQ issued to the vendors');
  }

  @Post(':id/vendors/:rfqVendorId/resend')
  @Roles(...BUYERS)
  @HttpCode(HttpStatus.OK)
  @idParam
  @ApiParam({ name: 'rfqVendorId', format: 'uuid' })
  @ApiOperation({ summary: 'Send the RFQ email to one vendor again' })
  @ApiResponse({ status: 200, type: RfqVendorEntryDto })
  async resend(
    @Param('id', ParseUUIDPipe) id: string, @Param('rfqVendorId', ParseUUIDPipe) rfqVendorId: string, @Request() req: any,
  ): Promise<ResponseDto<RfqVendorEntryDto>> {
    const entry = await this.service.resendVendorEmail(req.user.organizationId, id, rfqVendorId, actorOf(req));
    return ResponseDto.success(entry, entry.emailStatus === 'SENT' ? `RFQ sent to ${entry.vendorName}` : `The email to ${entry.vendorName} failed`);
  }

  @Get(':id/share-recipients')
  @Roles(...BUYERS)
  @idParam
  @ApiOperation({ summary: 'Material requisition users a vendor response can be shared with (requesters, reviewers, approvers)' })
  @ApiResponse({ status: 200, type: [RfqShareRecipientOptionDto] })
  async shareRecipients(@Param('id', ParseUUIDPipe) id: string, @Request() req: any): Promise<ResponseDto<RfqShareRecipientOptionDto[]>> {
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
    @Param('id', ParseUUIDPipe) id: string, @Param('rfqVendorId', ParseUUIDPipe) rfqVendorId: string,
    @Body() dto: RfqShareResponseDto, @Request() req: any,
  ): Promise<ResponseDto<RfqShareResultDto>> {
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
  async changeStatus(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateRfqStatusDto, @Request() req: any): Promise<ResponseDto<RfqResponseDto>> {
    return ResponseDto.updated(await this.service.changeStatus(req.user.organizationId, id, dto, actorOf(req)), 'RFQ status updated');
  }

  @Delete(':id')
  @Roles(...BUYERS)
  @idParam
  @ApiOperation({ summary: 'Delete a draft revision (a draft New Version returns the RFQ to the previous revision)' })
  async remove(@Param('id', ParseUUIDPipe) id: string, @Request() req: any): Promise<ResponseDto<null>> {
    await this.service.remove(req.user.organizationId, id, actorOf(req));
    return ResponseDto.deleted('RFQ deleted successfully');
  }

  // ── Vendor ───────────────────────────────────────────────────────

  @Get(':id/vendor-documents')
  @Roles(...VENDORS)
  @idParam
  @ApiOperation({ summary: 'Vendor: my Vendor Master documents (always included in my response)' })
  @ApiResponse({ status: 200, type: [RfqVendorDocumentDto] })
  async vendorDocuments(@Param('id', ParseUUIDPipe) id: string, @Request() req: any): Promise<ResponseDto<RfqVendorDocumentDto[]>> {
    return ResponseDto.success(await this.vendorResponses.vendorDocuments(req.user.organizationId, id, actorOf(req)));
  }

  @Get(':id/acknowledgement')
  @Roles(...VENDORS)
  @idParam
  @ApiOperation({ summary: 'Vendor: the RFQ Acknowledgement Form (the RFQ, my defaults and any acknowledgement given)' })
  @ApiResponse({ status: 200, type: RfqAcknowledgementFormDto })
  async acknowledgementForm(@Param('id', ParseUUIDPipe) id: string, @Request() req: any): Promise<ResponseDto<RfqAcknowledgementFormDto>> {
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
    @Param('id', ParseUUIDPipe) id: string, @Body() dto: RfqAcknowledgementDto, @Request() req: any,
  ): Promise<ResponseDto<RfqAcknowledgementFormDto>> {
    const form = await this.vendorResponses.acknowledge(req.user.organizationId, id, dto, actorOf(req));
    return ResponseDto.success(form, form.vendorStatus === 'DECLINED' ? 'RFQ declined' : 'RFQ acknowledged');
  }

  @Put(':id/vendor-response')
  @Roles(...VENDORS)
  @idParam
  @ApiOperation({
    summary: 'Vendor: save my response (prices / Not to Bid, other charges, checklist, compliance, deviations, documents)',
    description: 'With `submit: true` the response is submitted and the buyer is emailed.',
  })
  @ApiBody({ type: RfqVendorResponseDto })
  @ApiResponse({ status: 200, type: RfqResponseDto })
  async vendorResponse(
    @Param('id', ParseUUIDPipe) id: string, @Body() dto: RfqVendorResponseDto, @Request() req: any,
  ): Promise<ResponseDto<RfqResponseDto>> {
    const saved = await this.vendorResponses.saveResponse(req.user.organizationId, id, dto, actorOf(req));
    return ResponseDto.updated(saved, dto.submit ? 'Response submitted' : 'Response saved');
  }
}
