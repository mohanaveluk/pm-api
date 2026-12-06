import {
  CanActivate, ExecutionContext, Injectable, SetMetadata, UnauthorizedException,
  applyDecorators, createParamDecorator, UseGuards,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PROJECT_CONTEXT_HEADER } from './project-context.enums';
import { ActiveProjectContext, ProjectContextService } from './project-context.service';

export const PROJECT_SCOPED_KEY = 'projectScoped';

export interface ProjectScopedOptions {
  /**
   * Resolve the project when one is sent, but let the request through without
   * one (endpoints also used by external accounts, or by the admin area).
   * A project that IS sent is still fully validated.
   */
  optional?: boolean;
}

/**
 * Marks a controller or route as project-scoped: the request must carry a
 * valid active project (header `X-Project-Id`), checked against the
 * organization, the project's status and the user's assignment on every call.
 * The validated context is available through `@ActiveProject()`.
 *
 * Put it after JwtAuthGuard (it needs `req.user`).
 */
export const ProjectScoped = (options: ProjectScopedOptions = {}) =>
  applyDecorators(SetMetadata(PROJECT_SCOPED_KEY, options), UseGuards(ProjectContextGuard));

/** The validated active project of a `@ProjectScoped()` request (undefined when optional and none was sent). */
export const ActiveProject = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): ActiveProjectContext | undefined => ctx.switchToHttp().getRequest().projectContext,
);

@Injectable()
export class ProjectContextGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly projectContext: ProjectContextService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const user = req.user;
    if (!user?.userId) throw new UnauthorizedException();

    const options = this.reflector.getAllAndOverride<ProjectScopedOptions>(PROJECT_SCOPED_KEY, [
      context.getHandler(), context.getClass(),
    ]) ?? {};
    const raw = req.headers?.[PROJECT_CONTEXT_HEADER];
    const projectId = Array.isArray(raw) ? raw[0] : raw;

    // Vendors and external bid openers never work in a project context: their
    // access is decided by the module itself (RFQs issued to their vendor,
    // projects they are an authorizer of). Company users need a valid project.
    if (user.isInternal === false) return true;
    if (options.optional && !projectId) return true;

    try {
      req.projectContext = await this.projectContext.resolve(user, projectId);
      return true;
    } catch (e) {
      await this.projectContext.recordDenied(user, projectId, e, {
        ip: req.ip, userAgent: req.headers?.['user-agent'], resource: `${req.method} ${req.originalUrl ?? req.url}`,
      });
      throw e;
    }
  }
}
