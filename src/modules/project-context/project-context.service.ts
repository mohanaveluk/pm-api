import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { CustomLoggerService } from '../logger/custom-logger.service';
import { Project } from '../project/entities/project.entity';
import { ProjectStatus } from '../project/enums/project.enums';
import { UserProjectMapping } from '../user-project-mapping/entities/user-project-mapping.entity';
import { UserProjectMappingStatus } from '../user-project-mapping/enums/user-project-mapping.enums';
import { UserProjectAccessService } from '../user-project-mapping/user-project-access.service';
import { ProjectAccessAuditLog } from './project-access-audit-log.entity';
import {
  ENTERABLE_PROJECT_STATUSES, ProjectAccessEvent, ProjectAssignment, ProjectContextError,
} from './project-context.enums';

/** The signed-in user, as JwtStrategy puts it on the request. */
export interface ProjectContextActor {
  userId: string;
  email?: string | null;
  role?: string | null;
  organizationId: string;
  isInternal?: boolean;
}

/** The validated project every project-scoped request works in. */
export interface ActiveProjectContext {
  organizationId: string;
  userId: string;
  projectId: string;
  projectCode: string;
  projectName: string;
  projectStatus: ProjectStatus;
  /** Read from the project, for display (the read-only project label on project-scoped screens). */
  clientId: string | null;
  clientName: string | null;
  clientCode: string | null;
}

/** One card on the Project Selection screen. */
export interface ProjectCardDto {
  id: string;
  code: string;
  projectName: string;
  clientName: string | null;
  location: string | null;
  projectManagerName: string | null;
  startDate: string | null;
  plannedCompletionDate: string | null;
  /** The day the project was marked Completed, when it is. */
  actualCompletionDate: string | null;
  status: ProjectStatus;
  /** No reliable progress source exists yet (no WBS weighting / progress data): always null for now. */
  progressPercent: number | null;
  assignment: ProjectAssignment;
  /** Cancelled projects are listed but cannot be entered. */
  canEnter: boolean;
}

export interface ProjectSelectionDto {
  items: ProjectCardDto[];
  summary: { total: number; active: number; planned: number; onHold: number; completed: number; cancelled: number };
}

export interface RequestInfo { ip?: string | null; userAgent?: string | null; resource?: string | null }

const deny = (message: string, errorCode: ProjectContextError) =>
  new ForbiddenException({ message, errorCode });

/**
 * The Active Project Context: which projects a user may work in, and the check
 * every project-scoped request goes through. Assignments are read from the
 * database on every call (never from the token), so removing a user from a
 * project or closing it takes effect on their very next request.
 */
@Injectable()
export class ProjectContextService {
  constructor(
    @InjectRepository(Project) private readonly projects: Repository<Project>,
    @InjectRepository(UserProjectMapping) private readonly mappings: Repository<UserProjectMapping>,
    @InjectRepository(ProjectAccessAuditLog) private readonly audit: Repository<ProjectAccessAuditLog>,
    private readonly access: UserProjectAccessService,
    private readonly logger: CustomLoggerService,
  ) {}

  /** The projects shown on the selection screen: the same ones the user may see in Project Master. */
  async listMine(actor: ProjectContextActor, info: RequestInfo = {}): Promise<ProjectSelectionDto> {
    this.assertInternal(actor);
    const qb = this.projects.createQueryBuilder('p')
      .leftJoinAndSelect('p.client', 'cl')
      .leftJoinAndSelect('p.projectManager', 'pm')
      .where('p.organizationId = :org', { org: actor.organizationId })
      .andWhere('p.isDeleted = false')
      .orderBy('p.projectName', 'ASC');
    this.access.scope(qb, 'p', actor);
    const rows = await qb.getMany();

    const mapped = new Set(
      rows.length
        ? (await this.mappings.find({
            select: { projectId: true },
            where: { organizationId: actor.organizationId, userId: actor.userId, status: UserProjectMappingStatus.ACTIVE, isDeleted: false },
          })).map((m) => m.projectId)
        : [],
    );

    const items = rows.map((p) => this.toCard(p, actor, mapped));
    const count = (s: ProjectStatus) => items.filter((i) => i.status === s).length;
    await this.record(actor, ProjectAccessEvent.PROJECT_LIST_VIEWED, null, info);
    return {
      items,
      summary: {
        total: items.length,
        active: count(ProjectStatus.ACTIVE),
        planned: count(ProjectStatus.PLANNED),
        onHold: count(ProjectStatus.ON_HOLD),
        completed: count(ProjectStatus.COMPLETED),
        cancelled: count(ProjectStatus.CANCELLED),
      },
    };
  }

  /**
   * Validates that `projectId` may be the user's active project: internal user,
   * same organization, project exists and is not cancelled, user may see it
   * (administrator, project manager, creator, or actively assigned).
   */
  async resolve(actor: ProjectContextActor, projectId: string | null | undefined): Promise<ActiveProjectContext> {
    this.assertInternal(actor);
    if (!projectId) throw deny('Select a project to continue.', ProjectContextError.REQUIRED);
    if (!/^[0-9a-f-]{36}$/i.test(projectId)) throw deny('The selected project is not available.', ProjectContextError.INVALID);

    const project = await this.projects.findOne({
      where: { id: projectId, organizationId: actor.organizationId, isDeleted: false },
      relations: { client: true },
    });
    if (!project || !ENTERABLE_PROJECT_STATUSES.includes(project.status)
      || !(await this.access.canSee(actor.organizationId, project, actor))) {
      throw deny('The selected project is no longer available to you. Select a project to continue.', ProjectContextError.INVALID);
    }
    return {
      organizationId: actor.organizationId,
      userId: actor.userId,
      projectId: project.id,
      projectCode: project.code,
      projectName: project.projectName,
      projectStatus: project.status,
      clientId: project.clientId ?? null,
      clientName: project.client ? (project.client.displayName || project.client.clientName) : null,
      clientCode: project.client?.code ?? null,
    };
  }

  /** Choosing (or switching to) a project from the selection screen. */
  async select(
    actor: ProjectContextActor, projectId: string, previousProjectId: string | null, info: RequestInfo = {},
  ): Promise<ActiveProjectContext> {
    try {
      const ctx = await this.resolve(actor, projectId);
      const switched = !!previousProjectId && previousProjectId !== projectId;
      await this.record(actor, switched ? ProjectAccessEvent.PROJECT_SWITCHED : ProjectAccessEvent.PROJECT_SELECTED, projectId, {
        ...info, previousProjectId: switched ? previousProjectId : null,
      });
      return ctx;
    } catch (e) {
      await this.recordDenied(actor, projectId, e, { ...info, resource: info.resource ?? 'POST /project-context/select' });
      throw e;
    }
  }

  /**
   * The project a create / update must use: always the active project. A
   * different project sent by the client is refused rather than silently moved.
   * Without a context (external users, internal calls) the given value stands.
   */
  scopedProjectId(requested: string | null | undefined, ctx: ActiveProjectContext | undefined): string {
    if (!ctx) return requested as string;
    if (requested && requested !== ctx.projectId) {
      throw new ForbiddenException({
        message: `Records can only be created in the active project (${ctx.projectName}).`,
        errorCode: 'PROJECT_MISMATCH',
      });
    }
    return ctx.projectId;
  }

  /**
   * A record opened, changed or decided on must belong to the active project.
   * If it belongs to another project the user may work in, the answer says
   * which (errorCode RECORD_IN_OTHER_PROJECT) so the app can offer to switch;
   * otherwise it is simply not found — its existence is not disclosed.
   */
  async assertRecordInProject(
    actor: ProjectContextActor, ctx: ActiveProjectContext | undefined,
    recordProjectId: string | null | undefined, what: string,
  ): Promise<void> {
    if (!ctx || (recordProjectId && recordProjectId === ctx.projectId)) return;
    if (recordProjectId) {
      const other = await this.projects.findOne({ where: { id: recordProjectId, organizationId: actor.organizationId, isDeleted: false } });
      if (other && ENTERABLE_PROJECT_STATUSES.includes(other.status) && (await this.access.canSee(actor.organizationId, other, actor))) {
        throw new ForbiddenException({
          message: `This ${what} belongs to project ${other.projectName} (${other.code}). Switch to that project to open it.`,
          errorCode: 'RECORD_IN_OTHER_PROJECT',
          projectId: other.id, projectName: other.projectName, projectCode: other.code,
        });
      }
    }
    throw new NotFoundException(`${what.charAt(0).toUpperCase()}${what.slice(1)} not found`);
  }

  /** Audit a refused project-scoped request. Never throws. */
  async recordDenied(actor: ProjectContextActor | null, projectId: string | null | undefined, error: unknown, info: RequestInfo = {}): Promise<void> {
    if (!actor?.organizationId) return;
    const reason = (error as any)?.response?.errorCode ?? (error as any)?.message ?? 'denied';
    await this.record(actor, ProjectAccessEvent.PROJECT_ACCESS_DENIED, projectId ?? null, info, String(reason).slice(0, 255));
  }

  private toCard(p: Project, actor: ProjectContextActor, mapped: Set<string>): ProjectCardDto {
    const assignment = p.projectManagerId === actor.userId ? ProjectAssignment.PROJECT_MANAGER
      : mapped.has(p.id) ? ProjectAssignment.ASSIGNED
      : actor.email && p.createdBy?.toLowerCase() === actor.email.toLowerCase() ? ProjectAssignment.CREATOR
      : ProjectAssignment.ORGANIZATION;
    const pm = p.projectManager;
    const location = [p.siteLocation, p.city, p.state].filter((x) => !!x && String(x).trim()).join(', ') || null;
    return {
      id: p.id,
      code: p.code,
      projectName: p.projectName,
      clientName: p.client ? (p.client.displayName || p.client.clientName) : null,
      location,
      projectManagerName: pm ? `${pm.first_name ?? ''} ${pm.last_name ?? ''}`.trim() || pm.email : null,
      startDate: p.startDate ?? null,
      plannedCompletionDate: p.endDate ?? null,
      actualCompletionDate: p.status === ProjectStatus.COMPLETED && p.statusChangedAt
        ? new Date(p.statusChangedAt).toISOString().slice(0, 10) : null,
      status: p.status,
      progressPercent: null,
      assignment,
      canEnter: ENTERABLE_PROJECT_STATUSES.includes(p.status),
    };
  }

  private assertInternal(actor: ProjectContextActor): void {
    // Vendors and external bid openers keep their own flow; they never work in a project context.
    if (actor.isInternal === false) throw deny('Project selection is for company users only.', ProjectContextError.INVALID);
  }

  /** Insert-only; an audit failure never blocks the user. */
  private async record(
    actor: ProjectContextActor, eventType: ProjectAccessEvent, projectId: string | null,
    info: RequestInfo & { previousProjectId?: string | null }, denialReason: string | null = null,
  ): Promise<void> {
    try {
      await this.audit.insert({
        organizationId: actor.organizationId,
        projectId: projectId && /^[0-9a-f-]{36}$/i.test(projectId) ? projectId : null,
        previousProjectId: info.previousProjectId ?? null,
        userId: actor.userId ?? null,
        userEmail: actor.email ?? null,
        eventType,
        accessGranted: eventType !== ProjectAccessEvent.PROJECT_ACCESS_DENIED,
        denialReason,
        resource: info.resource?.slice(0, 255) ?? null,
        ipAddress: info.ip?.slice(0, 64) ?? null,
        userAgent: info.userAgent?.slice(0, 500) ?? null,
      });
    } catch (e) {
      this.logger.error(`Project access audit failed (${eventType})`, (e as Error)?.stack);
    }
  }
}
