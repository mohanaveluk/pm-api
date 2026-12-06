import { ProjectStatus } from '../project/enums/project.enums';

/**
 * The header the web app sends with every request once a project is chosen.
 * It is only a hint: ProjectContextGuard checks it against the organization,
 * the project's status and the user's assignment on every request.
 */
export const PROJECT_CONTEXT_HEADER = 'x-project-id';

/** Reasons returned as `errorCode` so the web app can send the user back to project selection. */
export enum ProjectContextError {
  /** No project chosen yet (header missing). */
  REQUIRED = 'PROJECT_CONTEXT_REQUIRED',
  /** The chosen project is unknown, closed, or no longer assigned to the user. */
  INVALID = 'PROJECT_CONTEXT_INVALID',
}

/**
 * Projects a user may enter. Cancelled projects are shown on the selection
 * screen (for the record) but cannot be entered. Completed projects can be
 * entered to read their history; each module still decides what may change.
 */
export const ENTERABLE_PROJECT_STATUSES: readonly ProjectStatus[] = [
  ProjectStatus.PLANNED, ProjectStatus.ACTIVE, ProjectStatus.ON_HOLD, ProjectStatus.COMPLETED,
];

/** Project-context audit events (append-only `project_access_audit_logs`). */
export enum ProjectAccessEvent {
  PROJECT_LIST_VIEWED   = 'PROJECT_LIST_VIEWED',
  PROJECT_SELECTED      = 'PROJECT_SELECTED',
  PROJECT_SWITCHED      = 'PROJECT_SWITCHED',
  PROJECT_ACCESS_DENIED = 'PROJECT_ACCESS_DENIED',
}

/** How the user is attached to a project, shown on the project card. */
export enum ProjectAssignment {
  PROJECT_MANAGER = 'PROJECT_MANAGER',
  ASSIGNED        = 'ASSIGNED',
  CREATOR         = 'CREATOR',
  ORGANIZATION    = 'ORGANIZATION', // administrators see every project of the organization
}
