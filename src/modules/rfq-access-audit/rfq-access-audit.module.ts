import { Controller, DefaultValuePipe, Get, Module, Param, ParseIntPipe, ParseUUIDPipe, Query, Request, UseGuards } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';
import { RolesGuard } from 'src/common/guards/roles.guard';
import { Roles } from 'src/common/decorators/roles.decorator';
import { InternalOnly } from 'src/common/decorators/internal-only.decorator';
import { ResponseDto } from 'src/common/dto/response.dto';
import { RfqAccessAuditLog } from './rfq-access-audit-log.entity';
import { RfqAccessAuditService } from './rfq-access-audit.service';
import { RFQ_AUDIT_READER_ROLES } from './rfq-access-audit.enums';

/** RFQ access audit trail — read-only, administrators of the organization only. */
@ApiTags('RFQ Access Audit')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard, RolesGuard)
@InternalOnly()
@Roles(...RFQ_AUDIT_READER_ROLES)
@Controller('rfq-access-audit')
export class RfqAccessAuditController {
  constructor(private readonly audit: RfqAccessAuditService) {}

  @Get('rfq/:rfqId/history')
  @ApiOperation({ summary: 'Access history of an RFQ across all its revisions (who viewed it, sealed or not, prices visible), newest first, with totals' })
  async history(
    @Param('rfqId', ParseUUIDPipe) rfqId: string,
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number,
    @Query('limit', new DefaultValuePipe(50), ParseIntPipe) limit: number,
    @Request() req: any,
  ) {
    return ResponseDto.success(await this.audit.historyForRfq(req.user.organizationId, rfqId, page, limit));
  }

  @Get('rfq/:rfqId')
  @ApiOperation({ summary: 'Access audit of an RFQ revision (views, downloads, price access, bid-opening steps), newest first' })
  async forRfq(
    @Param('rfqId', ParseUUIDPipe) rfqId: string,
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number,
    @Query('limit', new DefaultValuePipe(50), ParseIntPipe) limit: number,
    @Request() req: any,
  ) {
    return ResponseDto.success(await this.audit.forRfq(req.user.organizationId, rfqId, page, limit));
  }
}

@Module({
  imports: [TypeOrmModule.forFeature([RfqAccessAuditLog])],
  providers: [RfqAccessAuditService],
  controllers: [RfqAccessAuditController],
  exports: [RfqAccessAuditService],
})
export class RfqAccessAuditModule {}
