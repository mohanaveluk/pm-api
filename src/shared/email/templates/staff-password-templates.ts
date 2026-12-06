/**
 * Staff account password emails — same kit as the RFQ and bid opener emails
 * (EMAIL_KIT in rfq-issued-template.ts).
 *
 *   1. staffPasswordResetTemplate — "Forgot password" link (single-use, short-lived)
 *   2. staffSetPasswordTemplate — an administrator reset the password: set a new one (single-use link)
 *   3. staffPasswordChangedTemplate — confirmation after a reset
 *
 * No password is ever placed in an email. Every user value is escaped.
 */
import { EMAIL_KIT as K } from './rfq-issued-template';

const e = K.escapeHtml;

export interface StaffPasswordResetMail {
  recipientName: string;
  resetUrl: string;
  expiresAt: Date;
  supportEmail?: string;
}

export const staffPasswordResetSubject = (): string => 'Reset Your Password';

export const staffPasswordResetTemplate = (d: StaffPasswordResetMail): string => {
  const body = `
              <p class="em-text" style="${K.paragraph('0')}">Dear <strong style="${K.strong()}">${e(d.recipientName)}</strong>,</p>
              <p class="em-text" style="${K.paragraph()}">We received a request to reset the password of your account.</p>
              ${K.button(e(d.resetUrl), 'Reset Password')}
              ${K.callout('info', '⏱️', 'Short-lived, single-use link.', `It expires on ${K.formatDate(d.expiresAt)} and works once. Requesting another link cancels this one.`, true)}
              ${K.callout('danger', '⚠️', 'Did not ask for this?', 'Ignore this email — your password stays as it is.')}`;
  return K.renderShell({
    title: staffPasswordResetSubject(),
    preheader: e('Reset the password of your account.'),
    heroIcon: K.icons.key,
    heroIconAlt: 'Reset password',
    heroTitle: 'Reset Your Password',
    heroSubtitle: 'Project Management account',
    body,
    supportEmail: d.supportEmail,
  });
};

export interface StaffSetPasswordMail {
  recipientName: string;
  resetByName: string;
  setPasswordUrl: string;
  expiresAt: Date;
  supportEmail?: string;
}

export const staffSetPasswordSubject = (): string => 'Your Password Was Reset — Set a New One';

export const staffSetPasswordTemplate = (d: StaffSetPasswordMail): string => {
  const body = `
              <p class="em-text" style="${K.paragraph('0')}">Dear <strong style="${K.strong()}">${e(d.recipientName)}</strong>,</p>
              <p class="em-text" style="${K.paragraph()}">${e(d.resetByName)} reset the password of your account at your request. Your previous password no longer works and your signed-in sessions were signed out.</p>
              <p class="em-text" style="${K.paragraph()}">Choose your new password with the button below.</p>
              ${K.button(e(d.setPasswordUrl), 'Set New Password')}
              ${K.callout('info', '⏱️', 'Single-use link.', `It expires on ${K.formatDate(d.expiresAt)} and works once. If it expires, use “Forgot password?” on the sign-in page or ask your administrator again.`, true)}
              ${K.callout('danger', '⚠️', 'Did not ask for this?', 'Contact your administrator straight away.')}`;
  return K.renderShell({
    title: staffSetPasswordSubject(),
    preheader: e('Set a new password for your account.'),
    heroIcon: K.icons.lock,
    heroIconAlt: 'Set password',
    heroTitle: 'Set a New Password',
    heroSubtitle: 'Your administrator reset your password',
    body,
    supportEmail: d.supportEmail,
  });
};

export interface StaffPasswordChangedMail {
  recipientName: string;
  changedAt: Date;
  supportEmail?: string;
}

export const staffPasswordChangedSubject = (): string => 'Your Password Was Changed';

export const staffPasswordChangedTemplate = (d: StaffPasswordChangedMail): string => {
  const body = `
              <p class="em-text" style="${K.paragraph('0')}">Dear <strong style="${K.strong()}">${e(d.recipientName)}</strong>,</p>
              <p class="em-text" style="${K.paragraph()}">The password of your account was reset on ${K.formatDate(d.changedAt)}. Other signed-in sessions were signed out.</p>
              ${K.callout('success', '✅', 'Was this you?', 'Then there is nothing else to do.', true)}
              ${K.callout('danger', '⚠️', 'Not you?', 'Reset your password straight away and contact your administrator.')}`;
  return K.renderShell({
    title: staffPasswordChangedSubject(),
    preheader: e('Your password was changed.'),
    heroIcon: K.icons.ok,
    heroIconAlt: 'Password changed',
    heroTitle: 'Password Changed',
    heroSubtitle: 'Project Management account',
    body,
    supportEmail: d.supportEmail,
  });
};
