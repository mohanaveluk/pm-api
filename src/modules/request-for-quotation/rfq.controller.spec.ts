import { ForbiddenException } from '@nestjs/common';
import { RfqController } from './rfq.controller';
import { ProjectContextService } from '../project-context/project-context.service';

const ORG = '11111111-1111-1111-1111-111111111111';
const P1 = '22222222-2222-2222-2222-222222222222';
const P2 = '33333333-3333-3333-3333-333333333333';
const RFQ = '44444444-4444-4444-4444-444444444444';

/** Project isolation on the RFQ endpoints (the service's own rules are tested in rfq.service specs). */
describe('RfqController — active project', () => {
  const project: any = { projectId: P1, projectName: 'Anthur Pharma', projectCode: '0001' };
  const req: any = { user: { userId: 'u-1', organizationId: ORG, role: 'Buyer', email: 'b@x.test', isInternal: true } };

  function build(recordProject: string | null = P1) {
    const service: any = {
      findAll: jest.fn().mockResolvedValue({ items: [] }),
      findOne: jest.fn().mockResolvedValue({ id: RFQ }),
      create: jest.fn().mockResolvedValue({ id: RFQ }),
      projectIdOf: jest.fn().mockResolvedValue(recordProject),
    };
    const projects: any = { projects: { findOne: jest.fn().mockResolvedValue(null) }, access: { canSee: jest.fn() } };
    // The real checks, with a project repository that knows no other project.
    const context = new ProjectContextService(projects.projects, {} as any, { insert: jest.fn() } as any, projects.access, { error: jest.fn() } as any);
    const controller = new RfqController(service, {} as any, {} as any, context);
    return { controller, service };
  }

  it('lists the active project only — a projectId sent by the client is replaced', async () => {
    const { controller, service } = build();
    const query: any = { projectId: P2 };
    await controller.findAll(query, req, project);
    expect(service.findAll).toHaveBeenCalledWith(ORG, expect.objectContaining({ projectId: P1 }), expect.anything());
  });

  it('creates in the active project, and refuses another one', async () => {
    const { controller, service } = build();
    await controller.create({} as any, req, project);
    expect(service.create).toHaveBeenCalledWith(ORG, expect.objectContaining({ projectId: P1 }), expect.anything());
    await expect(controller.create({ projectId: P2 } as any, req, project)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('opens a record of the active project; one of another project is not found', async () => {
    await expect(build(P1).controller.findOne(RFQ, project, req)).resolves.toBeDefined();
    const other = build(P2);
    await expect(other.controller.findOne(RFQ, project, req)).rejects.toThrow('RFQ not found');
    expect(other.service.findOne).not.toHaveBeenCalled();
  });

  it('vendors (no project context) are left to the RFQ service', async () => {
    const { controller, service } = build(P2);
    await expect(controller.findOne(RFQ, undefined, { user: { ...req.user, isInternal: false } })).resolves.toBeDefined();
    expect(service.projectIdOf).not.toHaveBeenCalled();
  });
});
