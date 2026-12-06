/** Who a role is for: the organization's own staff, or external (vendor-side) users. */
export enum RoleType {
  INTERNAL = 'INTERNAL',
  EXTERNAL = 'EXTERNAL',
}

/** System roles meant for external users (set to EXTERNAL when the column is added). */
export const EXTERNAL_SYSTEM_ROLE_NAMES = ['ExternalUser', 'Vendor'];
