import { DataSource, EntityManager } from 'typeorm';
import { BidOpeningAuthorization } from './entities/bid-opening-authorization.entity';
import { BidOpeningAuthorizedUser } from './entities/bid-opening-authorized-user.entity';
import { AuthorizationStatus, AuthorizedUserStatus, AuthorizedUserType } from './enums/bid-opening.enums';

const today = (): string => new Date().toISOString().slice(0, 10);

/**
 * The internal users authorized for a project through Bid Opening Authorizers
 * (bid_opening_authorizations / bid_opening_authorized_users), as of today:
 * the project's active authorization valid today and its active internal users
 * valid today. External authorizers are left out — they open bids, nothing else.
 *
 * Used wherever "the project's approvers" are needed: the Material Requisition
 * reviewer / approver pickers and the Send for Evaluation email.
 * The caller still checks the user accounts (active, not deleted, internal).
 */
export async function projectAuthorizerIds(
  db: DataSource | EntityManager,
  organizationId: string,
  projectId: string | null | undefined,
): Promise<string[]> {
  if (!projectId) return [];
  const on = today();
  const authorization = await db.getRepository(BidOpeningAuthorization).findOne({
    where: { organizationId, projectId, isDeleted: false, status: AuthorizationStatus.ACTIVE },
    select: { id: true, validFrom: true, validUntil: true },
  });
  if (!authorization || authorization.validFrom > on || (authorization.validUntil && authorization.validUntil < on)) return [];
  const rows = await db.getRepository(BidOpeningAuthorizedUser).find({
    where: { authorizationId: authorization.id, status: AuthorizedUserStatus.ACTIVE, userType: AuthorizedUserType.INTERNAL },
    select: { id: true, userId: true, validFrom: true, validUntil: true },
  });
  return [...new Set(rows.filter((r) => r.validFrom <= on && (!r.validUntil || r.validUntil >= on)).map((r) => r.userId))];
}
