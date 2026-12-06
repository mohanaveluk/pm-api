import { Body, Controller, Get, Module, Post, Request, UseGuards } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsOptional, IsUUID } from 'class-validator';
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';
import { InternalOnly } from 'src/common/decorators/internal-only.decorator';
import { ResponseDto } from 'src/common/dto/response.dto';
import { RolesGuard } from 'src/common/guards/roles.guard';
import { Project } from '../project/entities/project.entity';
import { UserProjectMapping } from '../user-project-mapping/entities/user-project-mapping.entity';
import { UserProjectMappingModule } from '../user-project-mapping/user-project-mapping.module';
import { ProjectAccessAuditLog } from './project-access-audit-log.entity';
import { ActiveProject, ProjectContextGuard, ProjectScoped } from './project-context.guard';
import { ActiveProjectContext, ProjectContextService } from './project-context.service';

export class SelectProjectDto {
  @ApiProperty({ example: '6f1c1f5e-0d5c-4b38-9f43-5a4e7e2a9c11' })
  @IsUUID()
  projectId: string;

  @ApiPropertyOptional({ description: 'The project being left, when switching (audit only)' })
  @IsOptional()
  @IsUUID()
  previousProjectId?: string | null;
}

const infoOf = (req: any) => ({ ip: req.ip ?? null, userAgent: req.headers?.['user-agent'] ?? null });

/**
 * Project selection after sign-in. Company users only — vendors and external
 * bid openers keep their own flow. Each route re-reads the assignments from
 * the database; nothing about the chosen project is trusted from the browser.
 */
@ApiTags('Project Context')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard, RolesGuard)
@InternalOnly()
@Controller('project-context')
export class ProjectContextController {
  constructor(private readonly service: ProjectContextService) {}

  @Get('projects')
  @ApiOperation({ summary: 'The projects the signed-in user may work in, with a status summary' })
  async projects(@Request() req: any) {
    return ResponseDto.success(await this.service.listMine(req.user, infoOf(req)));
  }

  @Post('select')
  @ApiOperation({ summary: 'Validate a project as the active project (select or switch)' })
  async select(@Body() dto: SelectProjectDto, @Request() req: any) {
    return ResponseDto.success(await this.service.select(req.user, dto.projectId, dto.previousProjectId ?? null, infoOf(req)));
  }

  @Get('current')
  @ProjectScoped()
  @ApiOperation({ summary: 'Re-validate the active project sent in X-Project-Id (403 PROJECT_CONTEXT_INVALID when no longer allowed)' })
  current(@ActiveProject() ctx: ActiveProjectContext) {
    return ResponseDto.success(ctx);
  }
}

/**
 * Active Project Context. Other modules import this module and put
 * `@ProjectScoped()` on project-scoped controllers, then read the project from
 * `@ActiveProject()` instead of the request body or query.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([Project, UserProjectMapping, ProjectAccessAuditLog]),
    UserProjectMappingModule,
  ],
  providers: [ProjectContextService, ProjectContextGuard],
  controllers: [ProjectContextController],
  exports: [ProjectContextService, ProjectContextGuard],
})
export class ProjectContextModule {}
