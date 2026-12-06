import { GUARDS_METADATA } from '@nestjs/common/constants';
import { JwtAuthGuard } from 'src/common/guards/jwt-auth.guard';
import { ProjectContextGuard } from './project-context.guard';
import { MaterialRequisitionController } from '../material-requisition/material-requisition.controller';
import { RfqController } from '../request-for-quotation/rfq.controller';
import { BidOpeningController, BidOpeningSessionController } from '../bid-opening-authorizers/bid-opening-authorizers.controller';
import { ProjectContextController } from './project-context.module';

/**
 * ProjectContextGuard needs `req.user`, so it must run after JwtAuthGuard.
 * Class decorators apply bottom-up: `@ProjectScoped()` written below
 * `@UseGuards(JwtAuthGuard, …)` would run first and answer 401 to every call
 * (which signs the user out).
 */
describe('@ProjectScoped() guard order', () => {
  const guardsOf = (target: object): unknown[] => Reflect.getMetadata(GUARDS_METADATA, target) ?? [];

  it.each([
    ['MaterialRequisitionController', MaterialRequisitionController],
    ['RfqController', RfqController],
    ['BidOpeningSessionController', BidOpeningSessionController],
  ])('%s: JwtAuthGuard runs before ProjectContextGuard', (_, controller) => {
    const guards = guardsOf(controller);
    expect(guards).toContain(ProjectContextGuard);
    expect(guards.indexOf(JwtAuthGuard)).toBeGreaterThanOrEqual(0);
    expect(guards.indexOf(JwtAuthGuard)).toBeLessThan(guards.indexOf(ProjectContextGuard));
  });

  it.each([
    ['BidOpeningController', BidOpeningController],
    ['ProjectContextController', ProjectContextController],
  ])('%s: route-level scoping runs after the class guards (JwtAuthGuard on the class)', (_, controller) => {
    const classGuards = guardsOf(controller);
    expect(classGuards).toContain(JwtAuthGuard);
    expect(classGuards).not.toContain(ProjectContextGuard);
  });
});
