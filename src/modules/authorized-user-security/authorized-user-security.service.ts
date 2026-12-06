import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { EmailService } from 'src/shared/email/email.service';
import { EmailType } from 'src/shared/email/enums/email.enums';
import {
  authorizedUserPasswordChangedSubject, authorizedUserPasswordChangedTemplate, authorizedUserPasswordResetSubject,
  authorizedUserPasswordResetTemplate,
} from 'src/shared/email/templates/bid-opening-authorizer-templates';
import { CustomLoggerService } from '../logger/custom-logger.service';
import { User } from '../user/entity/user.entity';
import { PasswordArchive } from '../user/entity/password-archive.entity';
import { RefreshToken } from '../user/entity/refresh-token.entity';
import { AuthorizedUserAccount } from '../bid-opening-authorizers/entities/authorized-user-account.entity';
import { BidOpeningAuthorizedUser } from '../bid-opening-authorizers/entities/bid-opening-authorized-user.entity';
import {
  AuthorizedUserStatus, InvitationStatus, LOCKOUT_MINUTES, MAX_FAILED_ATTEMPTS, MAX_RESET_REQUESTS_PER_HOUR,
  PASSWORD_HISTORY_DEPTH, PASSWORD_PATTERN, PASSWORD_RULE_TEXT, RESET_TOKEN_MINUTES,
} from '../bid-opening-authorizers/enums/bid-opening.enums';
import { addMinutes, hashToken, newToken } from '../bid-opening-authorizers/authorized-user-tokens';

export interface AuthorizedUserProfileDto {
  fullName: string;
  email: string;
  organization: string | null;
  designation: string | null;
  country: string | null;
  userType: 'EXTERNAL';
  accountStatus: 'ACTIVE' | 'PENDING_ACTIVATION' | 'LOCKED' | 'INACTIVE';
  activatedAt: Date | null;
  passwordChangedAt: Date | null;
}

/** Same answer whether or not the email has an account (no account discovery). */
export const GENERIC_RESET_MESSAGE = 'If an authorized bid opener account exists for this email, a reset link has been sent.';

const fullName = (u: Pick<User, 'first_name' | 'last_name' | 'email'>): string =>
  [u.first_name, u.last_name].filter(Boolean).join(' ').trim() || u.email;

/**
 * Security of external authorized (bid opener) accounts: first-time
 * activation, forgot / reset password, change password, own profile.
 *
 * - Tokens are single-use: only their SHA-256 hash is stored, cleared on use.
 * - Passwords are bcrypt-hashed, must meet the complexity rule and may not
 *   repeat the last few passwords; they are never returned or logged.
 * - A change or reset revokes the account's refresh tokens (other sessions
 *   sign out when their access token expires) and emails a confirmation.
 * - Wrong current passwords count towards a lockout; reset emails are rate-limited.
 * - Activation / reset answers never reveal whether an email has an account.
 */
@Injectable()
export class AuthorizedUserSecurityService {
  constructor(
    @InjectRepository(AuthorizedUserAccount) private readonly accountRepo: Repository<AuthorizedUserAccount>,
    @InjectRepository(User) private readonly userRepo: Repository<User>,
    @InjectRepository(PasswordArchive) private readonly archiveRepo: Repository<PasswordArchive>,
    @InjectRepository(BidOpeningAuthorizedUser) private readonly userAuthRepo: Repository<BidOpeningAuthorizedUser>,
    private readonly dataSource: DataSource,
    private readonly emailService: EmailService,
    private readonly logger: CustomLoggerService,
  ) {}

  /** What the activation page shows before the password is set (no email address — only a first name). */
  async checkActivation(token: string): Promise<{ valid: boolean; firstName: string | null }> {
    const account = await this.accountByToken('activation', token);
    return { valid: !!account, firstName: account?.user?.first_name ?? null };
  }

  /** Sets the first password; the account becomes active and its email verified. */
  async activate(token: string, password: string, confirmPassword: string): Promise<{ message: string }> {
    this.assertNewPassword(password, confirmPassword);
    const account = await this.accountByToken('activation', token);
    if (!account) throw new BadRequestException('This activation link is invalid or has expired — ask your administrator to send a new one');
    const now = new Date();
    await this.dataSource.transaction(async (manager) => {
      await manager.update(User, { id: account.userId }, {
        password: await bcrypt.hash(password, 10), is_active: 1, is_email_verified: true, updated_at: now,
      });
      await manager.update(AuthorizedUserAccount, { id: account.id }, {
        activationTokenHash: null, activationTokenExpiry: null, activatedAt: now, passwordChangedAt: now, failedAttempts: 0, lockedUntil: null,
      });
      await manager.update(BidOpeningAuthorizedUser, { userId: account.userId, status: AuthorizedUserStatus.ACTIVE }, {
        invitationStatus: InvitationStatus.ACTIVATED, activatedAt: now,
      });
    });
    await this.confirm(account.user, 'activated', now);
    return { message: 'Your account is active. Sign in with your email and new password.' };
  }

  /** Emails a short-lived single-use reset link to an activated account; always answers the same. */
  async forgotPassword(email: string): Promise<{ message: string }> {
    const user = await this.userRepo.findOne({ where: { email: (email ?? '').trim().toLowerCase(), is_deleted: false } });
    const account = user ? await this.accountRepo.findOne({ where: { userId: user.id } }) : null;
    if (!user || !account || !account.activatedAt || user.is_active !== 1) return { message: GENERIC_RESET_MESSAGE };
    const now = new Date();
    const windowStart = account.resetWindowStartedAt && now.getTime() - account.resetWindowStartedAt.getTime() < 3_600_000
      ? account.resetWindowStartedAt : now;
    const count = windowStart === account.resetWindowStartedAt ? account.resetRequestCount : 0;
    if (count >= MAX_RESET_REQUESTS_PER_HOUR) {
      this.logger.warn(`Password reset rate limit reached for an authorized account`, AuthorizedUserSecurityService.name);
      return { message: GENERIC_RESET_MESSAGE };
    }
    const t = newToken();
    const expiresAt = addMinutes(now, RESET_TOKEN_MINUTES);
    await this.accountRepo.update({ id: account.id }, {
      resetTokenHash: t.hash, resetTokenExpiry: expiresAt, resetRequestCount: count + 1, resetWindowStartedAt: windowStart,
    });
    const url = `${(process.env.FRONTEND_URL ?? '').replace(/\/$/, '')}/authorized-user/reset-password?token=${encodeURIComponent(t.raw)}`;
    await this.send(user, EmailType.AUTHORIZED_USER_PASSWORD_RESET, authorizedUserPasswordResetSubject(),
      authorizedUserPasswordResetTemplate({ recipientName: fullName(user), resetUrl: url, expiresAt }), [t.raw, encodeURIComponent(t.raw)]);
    return { message: GENERIC_RESET_MESSAGE };
  }

  async resetPassword(token: string, password: string, confirmPassword: string): Promise<{ message: string }> {
    this.assertNewPassword(password, confirmPassword);
    const account = await this.accountByToken('reset', token);
    if (!account) throw new BadRequestException('This reset link is invalid or has expired — request a new one');
    await this.assertNotReused(account.user, password);
    const now = new Date();
    await this.setPassword(account, password, now, { resetTokenHash: null, resetTokenExpiry: null, failedAttempts: 0, lockedUntil: null });
    await this.confirm(account.user, 'reset', now);
    return { message: 'Your password has been reset. Sign in with your new password.' };
  }

  async changePassword(userId: string, currentPassword: string, newPassword: string, confirmPassword: string): Promise<{ message: string }> {
    const account = await this.accountRepo.findOne({ where: { userId }, relations: { user: true } });
    if (!account?.user) throw new ForbiddenException('Only authorized bid opener accounts can use this page');
    if (account.lockedUntil && account.lockedUntil > new Date()) {
      throw new ForbiddenException(`Too many incorrect passwords — try again after ${LOCKOUT_MINUTES} minutes`);
    }
    if (!(await bcrypt.compare(currentPassword ?? '', account.user.password))) {
      const failed = (account.failedAttempts ?? 0) + 1;
      await this.accountRepo.update({ id: account.id }, {
        failedAttempts: failed >= MAX_FAILED_ATTEMPTS ? 0 : failed,
        lockedUntil: failed >= MAX_FAILED_ATTEMPTS ? addMinutes(new Date(), LOCKOUT_MINUTES) : null,
      });
      throw new BadRequestException('The current password is incorrect');
    }
    this.assertNewPassword(newPassword, confirmPassword);
    if (await bcrypt.compare(newPassword, account.user.password)) throw new BadRequestException('Choose a password different from the current one');
    await this.assertNotReused(account.user, newPassword);
    const now = new Date();
    await this.setPassword(account, newPassword, now, { failedAttempts: 0, lockedUntil: null });
    await this.confirm(account.user, 'changed', now);
    return { message: 'Your password has been changed.' };
  }

  async profile(userId: string): Promise<AuthorizedUserProfileDto> {
    const account = await this.accountRepo.findOne({ where: { userId }, relations: { user: true } });
    if (!account?.user) throw new NotFoundException('No authorized bid opener account for this user');
    const u = account.user;
    const status: AuthorizedUserProfileDto['accountStatus'] = account.lockedUntil && account.lockedUntil > new Date() ? 'LOCKED'
      : !account.activatedAt ? 'PENDING_ACTIVATION' : u.is_active === 1 ? 'ACTIVE' : 'INACTIVE';
    return {
      fullName: fullName(u), email: u.email, organization: account.companyName, designation: account.designation, country: account.country,
      userType: 'EXTERNAL', accountStatus: status, activatedAt: account.activatedAt, passwordChangedAt: account.passwordChangedAt,
    };
  }

  // ── helpers ──────────────────────────────────────────────────────

  private assertNewPassword(password: string, confirm: string): void {
    if (!password || !PASSWORD_PATTERN.test(password)) throw new BadRequestException(`The password must have ${PASSWORD_RULE_TEXT}`);
    if (password !== confirm) throw new BadRequestException('The new password and its confirmation do not match');
  }

  /** The new password may not be the current one or one of the last PASSWORD_HISTORY_DEPTH. */
  private async assertNotReused(user: User, password: string): Promise<void> {
    const recent = await this.archiveRepo.find({ where: { userId: user.id }, order: { created_at: 'DESC' }, take: PASSWORD_HISTORY_DEPTH });
    for (const hash of [user.password, ...recent.map((r) => r.password)]) {
      if (hash && await bcrypt.compare(password, hash)) {
        throw new BadRequestException(`Choose a password you have not used recently (last ${PASSWORD_HISTORY_DEPTH})`);
      }
    }
  }

  private async setPassword(account: AuthorizedUserAccount, password: string, now: Date, accountValues: Partial<AuthorizedUserAccount>): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      await manager.save(PasswordArchive, manager.create(PasswordArchive, { password: account.user.password, userId: account.userId }));
      await manager.update(User, { id: account.userId }, { password: await bcrypt.hash(password, 10), updated_at: now });
      await manager.update(AuthorizedUserAccount, { id: account.id }, { ...accountValues, passwordChangedAt: now });
      // Other sessions cannot refresh any more.
      await manager.update(RefreshToken, { userId: account.userId, isRevoked: false }, { isRevoked: true });
    });
  }

  private async accountByToken(kind: 'activation' | 'reset', token: string): Promise<AuthorizedUserAccount | null> {
    if (!token || token.length < 20 || token.length > 200) return null;
    const hash = hashToken(token);
    const where = kind === 'activation' ? { activationTokenHash: hash } : { resetTokenHash: hash };
    const account = await this.accountRepo.findOne({ where, relations: { user: true } });
    if (!account?.user || account.user.is_deleted) return null;
    const expiry = kind === 'activation' ? account.activationTokenExpiry : account.resetTokenExpiry;
    if (!expiry || expiry < new Date()) return null;
    if (kind === 'activation' && account.activatedAt) return null;
    return account;
  }

  private async confirm(user: User, how: 'changed' | 'reset' | 'activated', changedAt: Date): Promise<void> {
    await this.send(user, EmailType.AUTHORIZED_USER_PASSWORD_CHANGED, authorizedUserPasswordChangedSubject({ recipientName: '', changedAt, how }),
      authorizedUserPasswordChangedTemplate({ recipientName: fullName(user), changedAt, how }), []);
  }

  private async send(user: User, type: EmailType, subject: string, html: string, redact: string[]): Promise<void> {
    try {
      await this.emailService.sendEmail({
        to: user.email, subject, html, emailType: type, organizationId: user.organizationId ?? null,
        cc: process.env.CC_EMAILS?.split(',').map((s) => s.trim()).filter(Boolean),
        reference: { type: 'USER', id: user.id }, redact,
      });
    } catch (err) {
      this.logger.error(`Authorized user email (${type}) failed: ${err instanceof Error ? err.message : String(err)}`, err instanceof Error ? err.stack : String(err));
    }
  }
}
