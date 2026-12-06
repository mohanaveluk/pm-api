/**
 * Bid opening authorizer emails — same palette, shell, buttons, detail cards
 * and callouts as the RFQ emails (EMAIL_KIT in rfq-issued-template.ts).
 *
 *   1. bidOpeningAuthorizationTemplate — you are an authorized bid opener (internal or external)
 *   2. authorizedUserActivationTemplate — activate your external account (single-use link)
 *   3. authorizedUserPasswordResetTemplate — reset link (single-use, short-lived)
 *   4. authorizedUserPasswordChangedTemplate — your password was changed
 *
 * No password is ever placed in an email. Every user value is escaped.
 */
import { EMAIL_KIT as K } from './rfq-issued-template';

const e = K.escapeHtml;

export interface BidOpeningAuthorizationMail {
  recipientName: string;
  isExternal: boolean;
  projectCode: string;
  projectName: string;
  clientName: string | null;
  assignedAt: Date;
  validFrom: string;
  validUntil: string | null;
  minimumParticipants: number;
  assignedByName: string;
  /** External account not activated yet: the activation link (else null). */
  activationUrl: string | null;
  activationExpiresAt: Date | null;
  loginUrl: string;
  supportEmail?: string;
}

export const bidOpeningAuthorizationSubject = (d: BidOpeningAuthorizationMail): string =>
  `You Have Been Assigned as an Authorized Bid Opener – ${d.projectName}`;

export const bidOpeningAuthorizationTemplate = (d: BidOpeningAuthorizationMail): string => {
  const validity = d.validUntil ? `${K.formatDay(d.validFrom)} – ${K.formatDay(d.validUntil)}` : `From ${K.formatDay(d.validFrom)} (no end date)`;
  const access = d.activationUrl
    ? `${K.button(e(d.activationUrl), 'Activate Your Account')}
       ${K.callout('info', '🔐', 'First, activate your account.', `Use the button above to set your own password. The link works once and expires on ${K.formatDate(d.activationExpiresAt ?? new Date())}. No password is sent by email.`, true)}`
    : `${K.button(e(d.loginUrl), 'Sign In')}
       ${K.callout('info', 'ℹ️', 'How to take part.', d.isExternal
        ? 'Sign in with the account you activated. When a sealed-bid opening of this project starts, you confirm your participation by signing in to the opening session with your own password.'
        : 'Sign in with your usual account. When a sealed-bid opening of this project starts, you confirm your participation by signing in to the opening session with your own password.', true)}`;
  const body = `
              <p class="em-text" style="${K.paragraph('0')}">Dear <strong style="${K.strong()}">${e(d.recipientName)}</strong>,</p>
              <p class="em-text" style="${K.paragraph()}">${e(d.assignedByName)} has authorized you to take part in opening the sealed bids of the project below.</p>
              ${K.detailsCard('Authorization', [
                { label: 'Project Code', value: e(d.projectCode) },
                { label: 'Project Name', value: e(d.projectName) },
                { label: 'Client', value: e(d.clientName ?? '—') },
                { label: 'Authorization Role', value: 'Authorized Bid Opener' },
                { label: 'Assigned On', value: K.formatDate(d.assignedAt) },
                { label: 'Valid', value: validity },
                { label: 'Quorum', value: `At least ${d.minimumParticipants} authorized participants must take part in an opening` },
              ])}
              ${access}
              ${K.callout('danger', '⚠️', 'Not expecting this?', 'Do not use the links in this email. Contact your administrator.')}`;
  return K.renderShell({
    title: bidOpeningAuthorizationSubject(d),
    preheader: e(`You are an authorized bid opener for ${d.projectCode} — ${d.projectName}.`),
    heroIcon: K.icons.lock,
    heroIconAlt: 'Authorized Bid Opener',
    heroTitle: 'Authorized Bid Opener',
    heroSubtitle: `${d.projectCode} — ${d.projectName}`,
    body,
    supportEmail: d.supportEmail,
  });
};

export interface AuthorizedUserActivationMail {
  recipientName: string;
  companyName: string | null;
  projectCode: string | null;
  projectName: string | null;
  activationUrl: string;
  expiresAt: Date;
  supportEmail?: string;
}

export const authorizedUserActivationSubject = (d: AuthorizedUserActivationMail): string =>
  `Activate Your Bid Opening Account – ${d.projectName ?? 'Sealed Bid Opening'}`;

export const authorizedUserActivationTemplate = (d: AuthorizedUserActivationMail): string => {
  const body = `
              <p class="em-text" style="${K.paragraph('0')}">Dear <strong style="${K.strong()}">${e(d.recipientName)}</strong>${d.companyName ? ` (${e(d.companyName)})` : ''},</p>
              <p class="em-text" style="${K.paragraph()}">An account has been created for you to take part in sealed bid openings${d.projectName ? ` of <strong style="${K.strong()}">${e(d.projectCode ?? '')} — ${e(d.projectName)}</strong>` : ''}. Activate it by setting your own password.</p>
              ${K.button(e(d.activationUrl), 'Activate Account')}
              ${K.callout('info', '🔐', 'Single-use link.', `The link can be used once and expires on ${K.formatDate(d.expiresAt)}. Choose a password of at least 10 characters with upper- and lower-case letters, a digit and a symbol.`, true)}
              ${K.callout('danger', '⚠️', 'Keep it private.', 'Never share the link or your password — sealed commercial bids are protected by it. If you did not expect this email, ignore it.')}`;
  return K.renderShell({
    title: authorizedUserActivationSubject(d),
    preheader: e('Activate your bid opening account and set your password.'),
    heroIcon: K.icons.key,
    heroIconAlt: 'Activate account',
    heroTitle: 'Activate Your Account',
    heroSubtitle: 'Set your password to get started.',
    body,
    supportEmail: d.supportEmail,
  });
};

export interface AuthorizedUserPasswordResetMail {
  recipientName: string;
  resetUrl: string;
  expiresAt: Date;
  supportEmail?: string;
}

export const authorizedUserPasswordResetSubject = (): string => 'Reset Your Authorized Bid Opener Password';

export const authorizedUserPasswordResetTemplate = (d: AuthorizedUserPasswordResetMail): string => {
  const body = `
              <p class="em-text" style="${K.paragraph('0')}">Dear <strong style="${K.strong()}">${e(d.recipientName)}</strong>,</p>
              <p class="em-text" style="${K.paragraph()}">We received a request to reset the password of your bid opening account.</p>
              ${K.button(e(d.resetUrl), 'Reset Password')}
              ${K.callout('info', '⏱️', 'Short-lived, single-use link.', `It expires on ${K.formatDate(d.expiresAt)} and works once.`, true)}
              ${K.callout('danger', '⚠️', 'Did not ask for this?', 'Ignore this email — your password stays as it is.')}`;
  return K.renderShell({
    title: authorizedUserPasswordResetSubject(),
    preheader: e('Reset the password of your bid opening account.'),
    heroIcon: K.icons.key,
    heroIconAlt: 'Reset password',
    heroTitle: 'Reset Your Password',
    heroSubtitle: 'Authorized bid opener account',
    body,
    supportEmail: d.supportEmail,
  });
};

export interface AuthorizedUserPasswordChangedMail {
  recipientName: string;
  changedAt: Date;
  how: 'changed' | 'reset' | 'activated';
  supportEmail?: string;
}

export const authorizedUserPasswordChangedSubject = (d: AuthorizedUserPasswordChangedMail): string =>
  d.how === 'activated' ? 'Your Bid Opening Account Is Active' : 'Your Bid Opening Account Password Was Changed';

export const authorizedUserPasswordChangedTemplate = (d: AuthorizedUserPasswordChangedMail): string => {
  const what = d.how === 'activated' ? 'Your account has been activated and your password set'
    : d.how === 'reset' ? 'The password of your account was reset' : 'The password of your account was changed';
  const body = `
              <p class="em-text" style="${K.paragraph('0')}">Dear <strong style="${K.strong()}">${e(d.recipientName)}</strong>,</p>
              <p class="em-text" style="${K.paragraph()}">${what} on ${K.formatDate(d.changedAt)}. Other signed-in sessions were signed out.</p>
              ${K.callout('success', '✅', 'Was this you?', 'Then there is nothing else to do.', true)}
              ${K.callout('danger', '⚠️', 'Not you?', 'Reset your password straight away and contact your administrator.')}`;
  return K.renderShell({
    title: authorizedUserPasswordChangedSubject(d),
    preheader: e(what + '.'),
    heroIcon: K.icons.ok,
    heroIconAlt: 'Password changed',
    heroTitle: d.how === 'activated' ? 'Account Activated' : 'Password Changed',
    heroSubtitle: 'Authorized bid opener account',
    body,
    supportEmail: d.supportEmail,
  });
};

// ── Bid Opening Authorization Password (separate from the sign-in password) ──

export interface BidOpeningOtpMail {
  recipientName: string;
  /** The one-time code — redacted in email_history by the sender. */
  code: string;
  expiresInMinutes: number;
  purpose: 'set' | 'reset' | 'validate';
  supportEmail?: string;
}

export const bidOpeningOtpSubject = (): string => 'Your Bid Opening Verification Code';

export const bidOpeningOtpTemplate = (d: BidOpeningOtpMail): string => {
  const what = d.purpose === 'validate' ? 'validate your account as a bid opening authorizer'
    : d.purpose === 'set' ? 'set up your Bid Opening Authorization Password' : 'reset your Bid Opening Authorization Password';
  const body = `
              <p class="em-text" style="${K.paragraph('0')}">Dear <strong style="${K.strong()}">${e(d.recipientName)}</strong>,</p>
              <p class="em-text" style="${K.paragraph()}">Use this code to ${what}:</p>
              <p style="margin:18px 0;text-align:center;font-size:30px;letter-spacing:8px;font-weight:700;font-family:Consolas,Menlo,monospace;">${e(d.code)}</p>
              ${K.callout('info', '⏱️', 'Single-use code.', `It expires in ${d.expiresInMinutes} minutes and works once. It is not your sign-in password.`, true)}
              ${K.callout('danger', '⚠️', 'Did not ask for this?', 'Do not share the code with anyone. Ignore this email — nothing changes without the code.')}`;
  return K.renderShell({
    title: bidOpeningOtpSubject(),
    preheader: e('Your bid opening verification code.'),
    heroIcon: K.icons.lock,
    heroIconAlt: 'Verification code',
    heroTitle: 'Verification Code',
    heroSubtitle: d.purpose === 'validate' ? 'Bid Opening — Validate User' : 'Bid Opening Authorization Password',
    body,
    supportEmail: d.supportEmail,
  });
};

export interface BidOpeningPasswordSetMail {
  recipientName: string;
  changedAt: Date;
  firstTime: boolean;
  supportEmail?: string;
}

export const bidOpeningPasswordSetSubject = (d: BidOpeningPasswordSetMail): string =>
  d.firstTime ? 'Your Bid Opening Authorization Password Was Set' : 'Your Bid Opening Authorization Password Was Changed';

export const bidOpeningPasswordSetTemplate = (d: BidOpeningPasswordSetMail): string => {
  const body = `
              <p class="em-text" style="${K.paragraph('0')}">Dear <strong style="${K.strong()}">${e(d.recipientName)}</strong>,</p>
              <p class="em-text" style="${K.paragraph()}">Your Bid Opening Authorization Password was ${d.firstTime ? 'set' : 'changed'} on ${K.formatDate(d.changedAt)}. Your sign-in password did not change.</p>
              ${K.callout('success', '✅', 'Was this you?', 'Then there is nothing else to do.', true)}
              ${K.callout('danger', '⚠️', 'Not you?', 'Reset the Bid Opening Authorization Password straight away and contact your administrator.')}`;
  return K.renderShell({
    title: bidOpeningPasswordSetSubject(d),
    preheader: e('Your bid opening authorization password changed.'),
    heroIcon: K.icons.ok,
    heroIconAlt: 'Password set',
    heroTitle: d.firstTime ? 'Password Set' : 'Password Changed',
    heroSubtitle: 'Bid Opening Authorization Password',
    body,
    supportEmail: d.supportEmail,
  });
};
