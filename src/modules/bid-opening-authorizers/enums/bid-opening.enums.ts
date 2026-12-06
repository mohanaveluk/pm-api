/** Internal (an existing company user) or external (an authorized outside person with a BidOpener account). */
export enum AuthorizedUserType {
  INTERNAL = 'INTERNAL',
  EXTERNAL = 'EXTERNAL',
}

export enum AuthorizationStatus {
  ACTIVE   = 'ACTIVE',
  INACTIVE = 'INACTIVE',
}

/** One user's authorization on a project. EXPIRED is worked out from validUntil, never stored. */
export enum AuthorizedUserStatus {
  ACTIVE   = 'ACTIVE',
  INACTIVE = 'INACTIVE',
  EXPIRED  = 'EXPIRED',
}

/** The email that told the user about the authorization (and, for a new external account, how to activate it). */
export enum InvitationStatus {
  PENDING      = 'PENDING',
  SENT         = 'SENT',
  ACTIVATED    = 'ACTIVATED',
  FAILED       = 'FAILED',
  NOT_REQUIRED = 'NOT_REQUIRED',
}

export enum AuthorizationRole {
  BID_OPENER = 'BID_OPENER',
}

export enum BidOpeningSessionStatus {
  IN_PROGRESS = 'IN_PROGRESS',
  OPENED      = 'OPENED',
  CANCELLED   = 'CANCELLED',
}

/** Role of an external authorized account (a built-in EXTERNAL role, see RoleSeederService). */
export const BID_OPENER_ROLE = 'BidOpener';

/** Who manages the authorizations. */
export const BID_OPENING_ADMIN_ROLES = ['OrganizationAdmin', 'SuperAdmin'];

/** Internal users recommended as bid openers. */
export const RECOMMENDED_INTERNAL_ROLES = ['ProcurementManager'];

export const DEFAULT_MINIMUM_PARTICIPANTS = 3;

/** Activation link lifetime; reset link lifetime. */
export const ACTIVATION_TOKEN_HOURS = 72;
// Shared account rules (staff use the same ones).
export {
  RESET_TOKEN_MINUTES, MAX_FAILED_ATTEMPTS, LOCKOUT_MINUTES, MAX_RESET_REQUESTS_PER_HOUR,
  PASSWORD_HISTORY_DEPTH, PASSWORD_PATTERN, PASSWORD_RULE_TEXT,
} from '../../../common/security/password-policy';
