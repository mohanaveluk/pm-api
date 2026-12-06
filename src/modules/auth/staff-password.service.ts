import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, IsNull, MoreThan, Repository } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { User } from '../user/entity/user.entity';
import { PasswordArchive } from '../user/entity/password-archive.entity';
import { RefreshToken } from '../user/entity/refresh-token.entity';
import { AuthorizedUserAccount } from '../bid-opening-authorizers/entities/authorized-user-account.entity';
import { PasswordResetLink, PasswordResetPurpose } from './entity/password-reset-link.entity';
import { EmailService } from 'src/shared/email/email.service';
import { EmailType } from 'src/shared/email/enums/email.enums';
import { CustomLoggerService } from '../logger/custom-logger.service';
import {
  ADMIN_RESET_LINK_HOURS, MAX_RESET_REQUESTS_PER_HOUR, PASSWORD_HISTORY_DEPTH, PASSWORD_PATTERN, PASSWORD_RULE_TEXT,
  RESET_TOKEN_MINUTES,
} from 'src/common/security/password-policy';
import { addHours, addMinutes, hashToken, newToken, unusablePassword } from 'src/common/security/secure-tokens';
import {
  staffPasswordChangedSubject, staffPasswordChangedTemplate, staffPasswordResetSubject, staffPasswordResetTemplate,
  staffSetPasswordSubject, staffSetPasswordTemplate,
} from 'src/shared/email/templates/staff-password-templates';

/** The only answer "Forgot password" ever gives — it never reveals whether an account exists. */
export const STAFF_RESET_MESSAGE = 'If an account exists for this email, a password reset link has been sent.';
const INVALID_LINK = 'This reset link is invalid or has expired — request a new one';

export interface AdminResetRequester {
  organizationId: string | null;
  role: string;
  userId: string;
  name: string;
}

/**
 * Password reset for staff and external (vendor-side) user accounts:
 *  - "Forgot password": an emailed, single-use, 30-minute link;
 *  - administrator reset: the current password stops working, sessions end,
 *    and the user gets a single-use 24-hour link to set a new password
 *    (no shared default password, nothing secret in the email).
 * Authorized bid openers have their own flow (authorized-user-security).
 */
@Injectable()
export class StaffPasswordService {
  constructor(
    @InjectRepository(User) private readonly userRepo: Repository<User>,
    @InjectRepository(PasswordArchive) private readonly archiveRepo: Repository<PasswordArchive>,
    @InjectRepository(PasswordResetLink) private readonly linkRepo: Repository<PasswordResetLink>,
    private readonly dataSource: DataSource,
    private readonly emailService: EmailService,
    private readonly logger: CustomLoggerService,
  ) {}

  /** Forgot password. Always resolves with the same message. */
  async requestReset(email: string, requestedIp: string | null): Promise<{ message: string }> {
    const normalized = (email ?? '').trim().toLowerCase();
    if (!normalized) return { message: STAFF_RESET_MESSAGE };
    const user = await this.userRepo.findOne({ where: { email: normalized, is_deleted: false } });
    if (!user || user.is_active != 1 || !user.is_email_verified || await this.isAuthorizedBidOpener(user.id)) {
      return { message: STAFF_RESET_MESSAGE };
    }
    const now = new Date();
    const recent = await this.linkRepo.count({ where: { userId: user.id, createdAt: MoreThan(addMinutes(now, -60)) } });
    if (recent >= MAX_RESET_REQUESTS_PER_HOUR) {
      this.logger.warn(`Password reset for '${user.email}' not sent: ${recent} requests in the last hour`);
      return { message: STAFF_RESET_MESSAGE };
    }

    const t = newToken();
    const expiresAt = addMinutes(now, RESET_TOKEN_MINUTES);
    await this.dataSource.transaction(async (manager) => {
      await this.retireOpenLinks(manager, user.id, now);
      await manager.save(PasswordResetLink, manager.create(PasswordResetLink, {
        userId: user.id, tokenHash: t.hash, purpose: PasswordResetPurpose.SELF_SERVICE, expiresAt, requestedIp: clip(requestedIp, 64),
      }));
    });
    const resetUrl = this.link(t.raw);
    await this.send(user, EmailType.PASSWORD_RESET, staffPasswordResetSubject(),
      staffPasswordResetTemplate({ recipientName: displayName(user), resetUrl, expiresAt }), [t.raw, resetUrl]);
    return { message: STAFF_RESET_MESSAGE };
  }

  /** Sets the new password from a reset / set-password link. The link works once. */
  async resetPassword(token: string, password: string, confirmPassword: string): Promise<{ message: string }> {
    const link = await this.openLink(token);
    if (!link) throw new BadRequestException(INVALID_LINK);
    const user = link.user;
    if (!user || user.is_deleted || user.is_active != 1) throw new BadRequestException(INVALID_LINK);
    assertNewPassword(password, confirmPassword);
    await this.assertNotReused(user, password);

    const now = new Date();
    await this.dataSource.transaction(async (manager) => {
      // Claim the link first: a second request with the same token finds nothing to update.
      const claimed = await manager.update(PasswordResetLink, { id: link.id, usedAt: IsNull() }, { usedAt: now });
      if (!claimed.affected) throw new BadRequestException(INVALID_LINK);
      await manager.save(PasswordArchive, manager.create(PasswordArchive, { password: user.password, userId: user.id }));
      await manager.update(User, { id: user.id }, {
        password: await bcrypt.hash(password, 10), updated_at: now, failed_login_attempts: 0, locked_until: null,
      });
      await this.retireOpenLinks(manager, user.id, now);
      await manager.update(RefreshToken, { userId: user.id, isRevoked: false }, { isRevoked: true });
    });
    await this.send(user, EmailType.PASSWORD_CHANGED, staffPasswordChangedSubject(),
      staffPasswordChangedTemplate({ recipientName: displayName(user), changedAt: now }), []);
    this.logger.log(`Password for '${user.email}' reset with a ${link.purpose === PasswordResetPurpose.ADMIN ? 'set-password' : 'reset'} link`);
    return { message: 'Your password has been reset. Sign in with your new password.' };
  }

  /**
   * Administrator reset for a user who has forgotten their password: the current
   * password stops working, every session ends, and the user is emailed a
   * single-use link to choose a new one. A mail failure does not undo it (the
   * admin resets again to send a new link), so it is reported via `emailSent`.
   */
  async adminReset(uguid: string, requester: AdminResetRequester): Promise<{ message: string; emailSent: boolean; expiresAt: Date }> {
    const user = await this.userRepo.findOne({ where: { uguid, is_deleted: false } });
    if (!user) throw new NotFoundException(`User with ID ${uguid} not found`);
    if (requester.role !== 'SuperAdmin' && requester.organizationId !== user.organizationId) {
      throw new ForbiddenException('Access denied to this organization');
    }
    if (await this.isAuthorizedBidOpener(user.id)) {
      throw new BadRequestException('This is an external authorized bid opener account — the user resets the password with "Forgot password" (a single-use link), or resend the activation from Bid Opening Authorizers.');
    }
    if (user.id === requester.userId) throw new BadRequestException('Use Change Password to update your own password');
    if (user.is_active != 1 || !user.is_email_verified) {
      throw new BadRequestException('Only active, verified users can have their password reset');
    }

    const now = new Date();
    const t = newToken();
    const expiresAt = addHours(now, ADMIN_RESET_LINK_HOURS);
    await this.dataSource.transaction(async (manager) => {
      await manager.save(PasswordArchive, manager.create(PasswordArchive, { password: user.password, userId: user.id }));
      // Nobody knows this password: the old one stops working until the user sets a new one.
      await manager.update(User, { id: user.id }, {
        password: await bcrypt.hash(unusablePassword(), 10), updated_at: now, failed_login_attempts: 0, locked_until: null,
      });
      await manager.update(RefreshToken, { userId: user.id, isRevoked: false }, { isRevoked: true });
      await this.retireOpenLinks(manager, user.id, now);
      await manager.save(PasswordResetLink, manager.create(PasswordResetLink, {
        userId: user.id, tokenHash: t.hash, purpose: PasswordResetPurpose.ADMIN, expiresAt, requestedBy: clip(requester.name, 255),
      }));
    });
    this.logger.log(`Password for '${user.email}' reset by ${requester.name} (${requester.userId}); set-password link sent`);

    const url = this.link(t.raw);
    const emailSent = await this.send(user, EmailType.ADMIN_PASSWORD_RESET, staffSetPasswordSubject(),
      staffSetPasswordTemplate({ recipientName: displayName(user), resetByName: requester.name, setPasswordUrl: url, expiresAt }),
      [t.raw, url], requester);
    return {
      message: emailSent
        ? `Password reset — a link to set a new password was emailed to ${user.email}`
        : `Password reset, but the email to ${user.email} could not be sent — reset again to send a new link`,
      emailSent,
      expiresAt,
    };
  }

  // ── helpers ──────────────────────────────────────────────────────

  private async openLink(token: string): Promise<PasswordResetLink | null> {
    if (!token || token.length < 20 || token.length > 200) return null;
    const link = await this.linkRepo.findOne({ where: { tokenHash: hashToken(token) }, relations: { user: true } });
    if (!link || link.usedAt || link.expiresAt < new Date()) return null;
    return link;
  }

  /** Any earlier unused link stops working (a new link, or a password change). */
  private async retireOpenLinks(manager: EntityManager, userId: string, now: Date): Promise<void> {
    await manager.update(PasswordResetLink, { userId, usedAt: IsNull() }, { usedAt: now });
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

  private async isAuthorizedBidOpener(userId: string): Promise<boolean> {
    try {
      return (await this.dataSource.getRepository(AuthorizedUserAccount).count({ where: { userId } })) > 0;
    } catch {
      return false;
    }
  }

  private link(raw: string): string {
    return `${(process.env.FRONTEND_URL ?? '').replace(/\/$/, '')}/auth/reset-password?token=${encodeURIComponent(raw)}`;
  }

  private async send(user: User, type: EmailType, subject: string, html: string, redact: string[], from?: AdminResetRequester): Promise<boolean> {
    try {
      await this.emailService.sendEmail({
        to: user.email, subject, html, emailType: type, organizationId: user.organizationId ?? null,
        reference: { type: 'USER', id: user.id }, redact,
        ...(from ? { fromUserId: from.userId, createdBy: from.name } : {}),
      });
      return true;
    } catch (err) {
      this.logger.error(`Password email (${type}) to '${user.email}' failed: ${err instanceof Error ? err.message : String(err)}`, err instanceof Error ? err.stack : String(err));
      return false;
    }
  }
}

export function assertNewPassword(password: string, confirm: string): void {
  if (!password || !PASSWORD_PATTERN.test(password)) throw new BadRequestException(`The password must have ${PASSWORD_RULE_TEXT}`);
  if (password !== confirm) throw new BadRequestException('The new password and its confirmation do not match');
}

function displayName(u: User): string {
  return [u.first_name, u.last_name].filter(Boolean).join(' ').trim() || u.email;
}

function clip(v: string | null | undefined, max: number): string | null {
  return v ? String(v).slice(0, max) : null;
}
