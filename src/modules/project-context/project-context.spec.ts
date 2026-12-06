import { ForbiddenException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { ProjectStatus } from '../project/enums/project.enums';
import { ProjectAccessEvent, ProjectAssignment, ProjectContextError } from './project-context.enums';
import { ProjectContextGuard } from './project-context.guard';
import { ProjectContextService } from './project-context.service';

const ORG = '11111111-1111-1111-1111-111111111111';
const P1 = '22222222-2222-2222-2222-222222222222';
const P2 = '33333333-3333-3333-3333-333333333333';
const USER = '44444444-4444-4444-4444-444444444444';

const project = (over: any = {}) => ({
  id: P1, organizationId: ORG, code: '0001', projectName: 'Anthur Pharma', status: ProjectStatus.ACTIVE,
  isDeleted: false, projectManagerId: null, createdBy: 'someone@x.test', startDate: '2026-01-01', endDate: '2026-12-31',
  siteLocation: 'Plot 4', city: 'Chennai', state: null, statusChangedAt: null,
  client: { clientName: 'Anthur Ltd', displayName: null }, projectManager: null, ...over,
});

function build(opts: { rows?: any[]; findOne?: any; canSee?: boolean; mapped?: string[] } = {}) {
  const qb: any = {
    leftJoinAndSelect: jest.fn().mockReturnThis(), where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(), orderBy: jest.fn().mockReturnThis(),
    getMany: jest.fn().mockResolvedValue(opts.rows ?? []),
  };
  const projects: any = { createQueryBuilder: jest.fn(() => qb), findOne: jest.fn().mockResolvedValue(opts.findOne ?? null) };
  const mappings: any = { find: jest.fn().mockResolvedValue((opts.mapped ?? []).map((projectId) => ({ projectId }))) };
  const audit: any = { insert: jest.fn().mockResolvedValue(undefined) };
  const access: any = { scope: jest.fn((q) => q), canSee: jest.fn().mockResolvedValue(opts.canSee ?? true) };
  const logger: any = { error: jest.fn() };
  const service = new ProjectContextService(projects, mappings, audit, access, logger);
  return { service, projects, audit, access, qb };
}

const actor = (over: any = {}) => ({ userId: USER, email: 'me@x.test', role: 'User', organizationId: ORG, isInternal: true, ...over });
const errorCode = async (p: Promise<unknown>) => {
  try { await p; return 'resolved'; } catch (e: any) { return e instanceof ForbiddenException ? (e.getResponse() as any).errorCode : e.constructor.name; }
};

describe('ProjectContextService', () => {
  it('lists the visible projects as cards with a summary, scoped by the access service', async () => {
    const { service, access, audit } = build({
      rows: [
        project({ projectManagerId: USER }),
        project({ id: P2, projectName: 'Rocket', status: ProjectStatus.CANCELLED, client: null }),
      ],
      mapped: [P2],
    });
    const res = await service.listMine(actor());
    expect(access.scope).toHaveBeenCalledWith(expect.anything(), 'p', expect.objectContaining({ userId: USER }));
    expect(res.items[0]).toMatchObject({
      clientName: 'Anthur Ltd', location: 'Plot 4, Chennai', assignment: ProjectAssignment.PROJECT_MANAGER,
      progressPercent: null, canEnter: true, plannedCompletionDate: '2026-12-31',
    });
    expect(res.items[1]).toMatchObject({ assignment: ProjectAssignment.ASSIGNED, canEnter: false });
    expect(res.summary).toMatchObject({ total: 2, active: 1, cancelled: 1 });
    expect(audit.insert).toHaveBeenCalledWith(expect.objectContaining({ eventType: ProjectAccessEvent.PROJECT_LIST_VIEWED }));
  });

  it('shows the completion day of a completed project', async () => {
    const { service } = build({ rows: [project({ status: ProjectStatus.COMPLETED, statusChangedAt: new Date('2026-10-02T10:00:00Z') })] });
    expect((await service.listMine(actor())).items[0].actualCompletionDate).toBe('2026-10-02');
  });

  it('resolves an assigned, open project of the organization', async () => {
    const { service, projects } = build({ findOne: project() });
    await expect(service.resolve(actor(), P1)).resolves.toMatchObject({ organizationId: ORG, projectId: P1, projectCode: '0001' });
    // Always looked up inside the user's own organization.
    expect(projects.findOne).toHaveBeenCalledWith(expect.objectContaining({ where: { id: P1, organizationId: ORG, isDeleted: false } }));
  });

  it('refuses: no project, malformed id, other organization / unknown, cancelled, not assigned, external user', async () => {
    expect(await errorCode(build().service.resolve(actor(), undefined))).toBe(ProjectContextError.REQUIRED);
    expect(await errorCode(build().service.resolve(actor(), "1' OR 1=1"))).toBe(ProjectContextError.INVALID);
    expect(await errorCode(build({ findOne: null }).service.resolve(actor(), P1))).toBe(ProjectContextError.INVALID);
    expect(await errorCode(build({ findOne: project({ status: ProjectStatus.CANCELLED }) }).service.resolve(actor(), P1))).toBe(ProjectContextError.INVALID);
    expect(await errorCode(build({ findOne: project(), canSee: false }).service.resolve(actor(), P1))).toBe(ProjectContextError.INVALID);
    expect(await errorCode(build({ findOne: project() }).service.resolve(actor({ isInternal: false }), P1))).toBe(ProjectContextError.INVALID);
  });

  it('records selecting, switching and refused selection', async () => {
    const ok = build({ findOne: project() });
    await ok.service.select(actor(), P1, null);
    await ok.service.select(actor(), P1, P2);
    expect(ok.audit.insert.mock.calls.map((c: any[]) => c[0].eventType)).toEqual([ProjectAccessEvent.PROJECT_SELECTED, ProjectAccessEvent.PROJECT_SWITCHED]);
    expect(ok.audit.insert.mock.calls[1][0].previousProjectId).toBe(P2);

    const no = build({ findOne: project(), canSee: false });
    await expect(no.service.select(actor(), P1, null)).rejects.toBeInstanceOf(ForbiddenException);
    expect(no.audit.insert).toHaveBeenCalledWith(expect.objectContaining({
      eventType: ProjectAccessEvent.PROJECT_ACCESS_DENIED, accessGranted: false, denialReason: ProjectContextError.INVALID,
    }));
  });

  it('resolves the client id with the project (a new RFQ defaults to it)', async () => {
    const { service } = build({ findOne: project({ clientId: 'c-1', client: { clientName: 'Anthur Ltd', displayName: null, code: '0007' } }) });
    await expect(service.resolve(actor(), P1)).resolves.toMatchObject({ clientId: 'c-1', clientName: 'Anthur Ltd', clientCode: '0007' });
  });

  const CTX: any = { projectId: P1, projectName: 'Anthur Pharma' };

  it('scopedProjectId: new records go to the active project; another project is refused', () => {
    const { service } = build();
    expect(service.scopedProjectId(undefined, CTX)).toBe(P1);
    expect(service.scopedProjectId(P1, CTX)).toBe(P1);
    let code: string | undefined;
    try { service.scopedProjectId(P2, CTX); } catch (e: any) { code = e instanceof ForbiddenException ? (e.getResponse() as any).errorCode : 'other'; }
    expect(code).toBe('PROJECT_MISMATCH');
    // No context (vendor callers): left to the record's own rules.
    expect(service.scopedProjectId(P2, undefined)).toBe(P2);
  });

  it('assertRecordInProject: passes in the active project, names another visible project, hides the rest', async () => {
    const same = build();
    await expect(same.service.assertRecordInProject(actor(), CTX, P1, 'RFQ')).resolves.toBeUndefined();
    await expect(same.service.assertRecordInProject(actor(), undefined, P2, 'RFQ')).resolves.toBeUndefined();
    expect(same.projects.findOne).not.toHaveBeenCalled();

    const other = build({ findOne: project({ id: P2, projectName: 'Rocket', code: '0002' }) });
    const err: any = await other.service.assertRecordInProject(actor(), CTX, P2, 'RFQ').catch((e) => e);
    expect(err).toBeInstanceOf(ForbiddenException);
    expect(err.getResponse()).toMatchObject({ errorCode: 'RECORD_IN_OTHER_PROJECT', projectId: P2, projectName: 'Rocket', projectCode: '0002' });
    expect(other.projects.findOne).toHaveBeenCalledWith({ where: { id: P2, organizationId: ORG, isDeleted: false } });

    // Not assigned / cancelled / unknown / no project: not found, nothing disclosed.
    await expect(build({ findOne: project({ id: P2 }), canSee: false }).service.assertRecordInProject(actor(), CTX, P2, 'RFQ')).rejects.toBeInstanceOf(NotFoundException);
    await expect(build({ findOne: project({ id: P2, status: ProjectStatus.CANCELLED }) }).service.assertRecordInProject(actor(), CTX, P2, 'RFQ')).rejects.toBeInstanceOf(NotFoundException);
    await expect(build({ findOne: null }).service.assertRecordInProject(actor(), CTX, P2, 'RFQ')).rejects.toBeInstanceOf(NotFoundException);
    await expect(build().service.assertRecordInProject(actor(), CTX, null, 'RFQ')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('an audit failure never blocks the user', async () => {
    const { service, audit } = build({ findOne: project() });
    audit.insert.mockRejectedValue(new Error('db down'));
    await expect(service.select(actor(), P1, null)).resolves.toMatchObject({ projectId: P1 });
  });
});

describe('ProjectContextGuard', () => {
  const ctxOf = (req: any) => ({ switchToHttp: () => ({ getRequest: () => req }), getHandler: () => null, getClass: () => null }) as any;
  const guardWith = (options: any, resolve: jest.Mock) => {
    const reflector: any = { getAllAndOverride: () => options };
    const svc: any = { resolve, recordDenied: jest.fn() };
    return { guard: new ProjectContextGuard(reflector, svc), svc };
  };

  it('puts the validated context on the request from the X-Project-Id header', async () => {
    const resolve = jest.fn().mockResolvedValue({ projectId: P1 });
    const { guard } = guardWith({}, resolve);
    const req: any = { user: actor(), headers: { 'x-project-id': P1 }, method: 'GET', url: '/x' };
    await expect(guard.canActivate(ctxOf(req))).resolves.toBe(true);
    expect(resolve).toHaveBeenCalledWith(req.user, P1);
    expect(req.projectContext).toEqual({ projectId: P1 });
  });

  it('refuses and audits a request without a valid project', async () => {
    const resolve = jest.fn().mockRejectedValue(new ForbiddenException({ message: 'x', errorCode: ProjectContextError.REQUIRED }));
    const { guard, svc } = guardWith({}, resolve);
    await expect(guard.canActivate(ctxOf({ user: actor(), headers: {}, method: 'GET', url: '/mr' }))).rejects.toBeInstanceOf(ForbiddenException);
    expect(svc.recordDenied).toHaveBeenCalledWith(expect.anything(), undefined, expect.anything(), expect.objectContaining({ resource: 'GET /mr' }));
  });

  it('optional: passes without a project or for external users, but still validates a project that is sent', async () => {
    const resolve = jest.fn().mockRejectedValue(new ForbiddenException('no'));
    const { guard } = guardWith({ optional: true }, resolve);
    await expect(guard.canActivate(ctxOf({ user: actor(), headers: {} }))).resolves.toBe(true);
    await expect(guard.canActivate(ctxOf({ user: actor({ isInternal: false }), headers: { 'x-project-id': P1 } }))).resolves.toBe(true);
    await expect(guard.canActivate(ctxOf({ user: actor(), headers: { 'x-project-id': P1 }, method: 'GET', url: '/' }))).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('required: external users (vendors, bid openers) pass without a project and are never resolved', async () => {
    const resolve = jest.fn();
    const { guard } = guardWith({}, resolve);
    const req: any = { user: actor({ isInternal: false }), headers: {} };
    await expect(guard.canActivate(ctxOf(req))).resolves.toBe(true);
    expect(resolve).not.toHaveBeenCalled();
    expect(req.projectContext).toBeUndefined();
  });

  it('needs a signed-in user', async () => {
    const { guard } = guardWith({}, jest.fn());
    await expect(guard.canActivate(ctxOf({ headers: {} }))).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
