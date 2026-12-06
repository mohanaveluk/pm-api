/**
 * Password and sign-in rules shared by every account type (staff, external
 * users, authorized bid openers). The API enforces them; the UI only mirrors
 * PASSWORD_PATTERN for feedback.
 */

/** ≥ 10 characters with upper case, lower case, a digit and a symbol. */
export const PASSWORD_PATTERN = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{10,128}$/;
export const PASSWORD_RULE_TEXT = 'at least 10 characters with an upper-case letter, a lower-case letter, a digit and a symbol';
/** A new password may not repeat the current one or any of the last N. */
export const PASSWORD_HISTORY_DEPTH = 5;

/** Wrong passwords in a row before the account is locked, and for how long. */
export const MAX_FAILED_ATTEMPTS = 5;
export const LOCKOUT_MINUTES = 15;

/** Self-service reset links: lifetime and at most this many emails per account per hour. */
export const RESET_TOKEN_MINUTES = 30;
export const MAX_RESET_REQUESTS_PER_HOUR = 3;
/** Set-password link an administrator sends to a staff member who forgot their password. */
export const ADMIN_RESET_LINK_HOURS = 24;
