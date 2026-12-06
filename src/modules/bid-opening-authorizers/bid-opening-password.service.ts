import {
  BadRequestException, ForbiddenException, HttpException, HttpStatus, Injectable, InternalServerErrorException, Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { createHmac, randomInt } from 'crypto';
import { CustomLoggerService } from '../logger/custom-logger.service';
import { EmailService } from 'src/shared/email/email.service';
import { EmailType } from 'src/shared/email/enums/email.enums';
import {
  bidOpeningOtpSubject, bidOpeningOtpTemplate, bidOpeningPasswordSetSubject, bidOpeningPasswordSetTemplate,
} from 'src/shared/email/templates/bid-opening-authorizer-templates';
import { User } from '../user/entity/user.entity';
import { RfqAccessAuditService, AccessContext } from '../rfq-access-audit/rfq-access-audit.service';
import { RfqAccessEvent } from '../rfq-access-audit/rfq-access-audit.enums';
import { BidOpeningCredential } from './entities/bid-opening-credential.entity';
import { BidOpeningAuthorizedUser } from './entities/bid-opening-authorized-user.entity';
import { AuthorizedUserStatus } from './enums/bid-opening.enums';
import { LOCKOUT_MINUTES, MAX_FAILED_ATTEMPTS, PASSWORD_PATTERN, PASSWORD_RULE_TEXT } from '../../common/security/password-policy';
import { addMinutes, newToken, sameHash, hashToken } from '../../common/security/secure-tokens';

/** One-time code: lifetime, wrong tries per code, gap between sends, sends per hour. */
export const OTP_MINUTES = 10;
export const MAX_OTP_ATTEMPTS = 5;
export const OTP_RESEND_SECONDS = 60;
export const MAX_OTP_PER_HOUR = 5;
/** After a verified code, the new password must be set within this time. */
export const RESET_TICKET_MINUTES = 10;
const BCRYPT_ROUNDS = 12;

export interface PasswordActor { userId: string; email: string; name: string; organizationId: string; userType: string }

export interface BidPasswordStatusDto {
  hasPassword: boolean;
  passwordSetAt: Date | null;
  locked: boolean;
  lockedUntil: Date | null;
  /** When another code may be requested (null = now). */
  resendAvailableAt: Date | null;
  /** The address codes go to, masked (a***@example.com). */
  maskedEmail: string;
}

export type PasswordCheck = 'ok' | 'wrong' | 'locked' | 'not-set';

export const maskEmail = (email: string): string => {
  const [name, domain] = (email ?? '').split('@');
  if (!domain) return '***';
  return `${name.slice(0, 1)}${'*'.repeat(Math.max(2, Math.min(name.length - 1, 6)))}@${domain}`;
};

/**
 * Bid Opening Authorization Password — a second secret, independent of the
 * sign-in password, that an authorized bid opener enters to authorize the
 * opening of sealed bids.
 *
 * - Only users holding an active bid-opening authorization have one.
 * - It is set (first time) and reset (forgotten) the same way: a 6-digit code
 *   is sent to the signed-in user's own email → the code is verified → a
 *   short-lived single-use ticket → the new password. The user is already
 *   signed in, so no address is ever looked up from input (no enumeration).
 * - Stored as a bcrypt hash; the code and the ticket only as keyed hashes.
 *   No plaintext password, code or ticket is logged, audited or kept.
 * - Wrong passwords lock it for LOCKOUT_MINUTES after MAX_FAILED_ATTEMPTS.
 */
@Injectable()
export class BidOpeningPasswordService {
  constructor(
    @InjectRepository(BidOpeningCredential) private readonly credentialRepo: Repository<BidOpeningCredential>,
    @InjectRepository(BidOpeningAuthorizedUser) private readonly grantRepo: Repository<BidOpeningAuthorizedUser>,
    @InjectRepository(User) private readonly userRepo: Repository<User>,
    private readonly dataSource: DataSource,
    private readonly logger: CustomLoggerService,
    private readonly emailService: EmailService,
    @Optional() private readonly audit?: RfqAccessAuditService,
  ) {}

  async status(actor: PasswordActor): Promise<BidPasswordStatusDto> {
    await this.assertBidOpener(actor);
    const c = await this.credentialRepo.findOne({ where: { userId: actor.userId } });
    const now = new Date();
    const locked = !!c?.lockedUntil && c.lockedUntil > now;
    const resendAt = c?.otpSentAt ? new Date(c.otpSentAt.getTime() + OTP_RESEND_SECONDS * 1000) : null;
    return {
      hasPassword: !!c?.passwordHash,
      passwordSetAt: c?.passwordSetAt ?? null,
      locked,
      lockedUntil: locked ? c!.lockedUntil : null,
      resendAvailableAt: resendAt && resendAt > now ? resendAt : null,
      maskedEmail: maskEmail(actor.email),
    };
  }

  /** Sends a one-time code to the signed-in user's own email (set or reset). */
  async requestOtp(actor: PasswordActor, ctx: AccessContext): Promise<{ maskedEmail: string; expiresInSeconds: number; resendAfterSeconds: number }> {
    await this.assertBidOpener(actor);
    const now = new Date();
    const c = await this.credentialOf(actor.userId);
    if (c.otpSentAt && now.getTime() - c.otpSentAt.getTime() < OTP_RESEND_SECONDS * 1000) {
      // datetime columns drop the milliseconds: never say more than the full gap.
      const wait = Math.min(OTP_RESEND_SECONDS, Math.ceil((OTP_RESEND_SECONDS * 1000 - (now.getTime() - c.otpSentAt.getTime())) / 1000));
      throw new HttpException(`Please wait ${wait} seconds before requesting another code.`, HttpStatus.TOO_MANY_REQUESTS);
    }
    const windowOpen = c.otpWindowStartedAt && now.getTime() - c.otpWindowStartedAt.getTime() < 3_600_000;
    const sent = windowOpen ? c.otpRequestCount : 0;
    if (sent >= MAX_OTP_PER_HOUR) {
      await this.auditEvent(actor, RfqAccessEvent.OTP_REQUESTED, ctx, false, 'Hourly code limit reached');
      throw new HttpException('Too many codes requested. Try again in an hour.', HttpStatus.TOO_MANY_REQUESTS);
    }
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    await this.credentialRepo.update({ id: c.id }, {
      otpHash: this.otpHash(actor.userId, code),
      otpExpiresAt: addMinutes(now, OTP_MINUTES),
      otpAttempts: 0,
      otpSentAt: now,
      otpRequestCount: sent + 1,
      otpWindowStartedAt: windowOpen ? c.otpWindowStartedAt : now,
      // A new code cancels any ticket from an earlier one.
      resetTicketHash: null,
      resetTicketExpiresAt: null,
    });
    const mail = { recipientName: actor.name, code, expiresInMinutes: OTP_MINUTES, purpose: c.passwordHash ? 'reset' as const : 'set' as const };
    let delivered = false;
    try {
      delivered = !!(await this.emailService.sendEmail({
        to: actor.email,
        cc: 'gcpstudy0@gmail.com',
        subject: bidOpeningOtpSubject(),
        html: bidOpeningOtpTemplate(mail),
        emailType: EmailType.BID_OPENING_OTP,
        organizationId: actor.organizationId,
        fromUserId: actor.userId,
        createdBy: actor.email,
        reference: { type: 'BID_OPENING_PASSWORD', id: c.id },
        redact: [code],
        confidential: true,
      }));
    } catch (err) {
      this.logger.error(`Bid opening code email failed: ${err instanceof Error ? err.message : String(err)}`, err instanceof Error ? err.stack : String(err));
    }
    if (!delivered) {
      // The code was never seen; let the user try again straight away.
      await this.credentialRepo.update({ id: c.id }, { otpHash: null, otpExpiresAt: null, otpSentAt: null, otpRequestCount: sent });
      await this.auditEvent(actor, RfqAccessEvent.OTP_REQUESTED, ctx, false, 'Email not delivered');
      throw new InternalServerErrorException('The code could not be emailed. Please try again in a moment.');
    }
    await this.auditEvent(actor, RfqAccessEvent.OTP_REQUESTED, ctx, true, null);
    return { maskedEmail: maskEmail(actor.email), expiresInSeconds: OTP_MINUTES * 60, resendAfterSeconds: OTP_RESEND_SECONDS };
  }

  /** Checks the code; a correct one is used up and exchanged for a short-lived ticket to set the password. */
  async verifyOtp(actor: PasswordActor, code: string, ctx: AccessContext): Promise<{ resetTicket: string; expiresInSeconds: number }> {
    await this.assertBidOpener(actor);
    const outcome = await this.dataSource.transaction(async (manager) => {
      const c = await manager.findOne(BidOpeningCredential, { where: { userId: actor.userId }, lock: { mode: 'pessimistic_write' } });
      const now = new Date();
      if (!c?.otpHash || !c.otpExpiresAt || c.otpExpiresAt <= now) return { ok: false as const, reason: 'expired' };
      if (!sameHash(c.otpHash, this.otpHash(actor.userId, String(code ?? '').trim()))) {
        const attempts = c.otpAttempts + 1;
        const spent = attempts >= MAX_OTP_ATTEMPTS;
        await manager.update(BidOpeningCredential, { id: c.id }, spent
          ? { otpAttempts: attempts, otpHash: null, otpExpiresAt: null }
          : { otpAttempts: attempts });
        return { ok: false as const, reason: spent ? 'spent' : 'wrong' };
      }
      const ticket = newToken();
      await manager.update(BidOpeningCredential, { id: c.id }, {
        otpHash: null, otpExpiresAt: null, otpAttempts: 0,
        resetTicketHash: ticket.hash, resetTicketExpiresAt: addMinutes(now, RESET_TICKET_MINUTES),
      });
      return { ok: true as const, ticket: ticket.raw };
    });
    if (!outcome.ok) {
      await this.auditEvent(actor, RfqAccessEvent.OTP_FAILED, ctx, false, outcome.reason === 'wrong' ? 'Wrong code' : outcome.reason === 'spent' ? 'Too many wrong codes' : 'No valid code');
      throw new BadRequestException(outcome.reason === 'wrong'
        ? 'The code is incorrect.'
        : outcome.reason === 'spent'
          ? 'Too many wrong codes — request a new code.'
          : 'The code has expired or was already used — request a new code.');
    }
    await this.auditEvent(actor, RfqAccessEvent.OTP_VERIFIED, ctx, true, null);
    return { resetTicket: outcome.ticket, expiresInSeconds: RESET_TICKET_MINUTES * 60 };
  }

  /** Sets the password with a ticket from verifyOtp (single use). */
  async setPassword(actor: PasswordActor, resetTicket: string, newPassword: string, ctx: AccessContext): Promise<BidPasswordStatusDto> {
    await this.assertBidOpener(actor);
    if (!PASSWORD_PATTERN.test(newPassword ?? '')) throw new BadRequestException(`The password must have ${PASSWORD_RULE_TEXT}.`);
    const user = await this.userRepo.findOne({ where: { id: actor.userId }, select: { id: true, password: true } });
    if (user?.password && await bcrypt.compare(newPassword, user.password)) {
      throw new BadRequestException('Choose a password different from your sign-in password.');
    }
    const hash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
    const firstTime = await this.dataSource.transaction(async (manager) => {
      const c = await manager.findOne(BidOpeningCredential, { where: { userId: actor.userId }, lock: { mode: 'pessimistic_write' } });
      const now = new Date();
      if (!c?.resetTicketHash || !c.resetTicketExpiresAt || c.resetTicketExpiresAt <= now || !sameHash(c.resetTicketHash, hashToken(resetTicket ?? ''))) {
        return null;
      }
      const first = !c.passwordHash;
      await manager.update(BidOpeningCredential, { id: c.id }, {
        passwordHash: hash, passwordSetAt: now, failedAttempts: 0, lockedUntil: null,
        resetTicketHash: null, resetTicketExpiresAt: null,
      });
      return first;
    });
    if (firstTime === null) {
      await this.auditEvent(actor, RfqAccessEvent.BID_PASSWORD_SET, ctx, false, 'Invalid or expired verification');
      throw new BadRequestException('The verification has expired or was already used — request a new code.');
    }
    await this.auditEvent(actor, RfqAccessEvent.BID_PASSWORD_SET, ctx, true, null, { firstTime });
    this.logger.log(`Bid opening authorization password ${firstTime ? 'set' : 'reset'} for user ${actor.userId}`, BidOpeningPasswordService.name);
    void this.emailService.sendEmail({
      to: actor.email,
      subject: bidOpeningPasswordSetSubject({ recipientName: actor.name, changedAt: new Date(), firstTime }),
      html: bidOpeningPasswordSetTemplate({ recipientName: actor.name, changedAt: new Date(), firstTime }),
      emailType: EmailType.BID_OPENING_PASSWORD_SET,
      organizationId: actor.organizationId,
      fromUserId: actor.userId,
      createdBy: actor.email,
      reference: { type: 'BID_OPENING_PASSWORD', id: actor.userId },
    }).catch((err) => this.logger.error(`Bid opening password confirmation email failed: ${err instanceof Error ? err.message : String(err)}`));
    return this.status(actor);
  }

  /**
   * Checks the bid-opening password of a user (never the sign-in password).
   * Wrong passwords count towards the lockout; a correct one clears it.
   */
  async check(userId: string, password: string): Promise<PasswordCheck> {
    const c = await this.credentialRepo.findOne({ where: { userId } });
    if (!c?.passwordHash) return 'not-set';
    const now = new Date();
    if (c.lockedUntil && c.lockedUntil > now) return 'locked';
    if (password && await bcrypt.compare(password, c.passwordHash)) {
      await this.credentialRepo.update({ id: c.id }, { failedAttempts: 0, lockedUntil: null, lastAuthorizedAt: now });
      return 'ok';
    }
    const failed = (c.failedAttempts ?? 0) + 1;
    const lock = failed >= MAX_FAILED_ATTEMPTS;
    await this.credentialRepo.update({ id: c.id }, {
      failedAttempts: lock ? 0 : failed,
      lockedUntil: lock ? addMinutes(now, LOCKOUT_MINUTES) : null,
    });
    if (lock) this.logger.warn(`Bid opening password of user ${userId} locked after ${failed} wrong attempts`);
    return lock ? 'locked' : 'wrong';
  }

  async hasPassword(userId: string): Promise<boolean> {
    return !!(await this.credentialRepo.findOne({ where: { userId }, select: { id: true, passwordHash: true } }))?.passwordHash;
  }

  /** Only users holding a bid-opening authorization (any project of their organization) have this password. */
  private async assertBidOpener(actor: PasswordActor): Promise<void> {
    const grants = await this.grantRepo.count({
      where: { organizationId: actor.organizationId, userId: actor.userId, status: AuthorizedUserStatus.ACTIVE },
    });
    if (!grants) throw new ForbiddenException('You are not an authorized bid opener');
  }

  private async credentialOf(userId: string): Promise<BidOpeningCredential> {
    const found = await this.credentialRepo.findOne({ where: { userId } });
    if (found) return found;
    try {
      return await this.credentialRepo.save(this.credentialRepo.create({ userId }));
    } catch {
      // Created by a parallel request (unique userId).
      return this.credentialRepo.findOneOrFail({ where: { userId } });
    }
  }

  /** Keyed hash of a one-time code: a database reader cannot brute-force 10^6 codes without the server key. */
  private otpHash(userId: string, code: string): string {
    const key = process.env.BID_OPENING_OTP_KEY || process.env.JWT_SECRET;
    if (!key) throw new InternalServerErrorException('The server is not configured for verification codes');
    return createHmac('sha256', key).update(`${userId}:${code}`, 'utf8').digest('hex');
  }

  private async auditEvent(
    actor: PasswordActor, eventType: RfqAccessEvent, ctx: AccessContext, granted: boolean, denialReason: string | null,
    metadata: Record<string, unknown> | null = null,
  ): Promise<void> {
    await this.audit?.record({
      organizationId: actor.organizationId, eventType, userId: actor.userId, userType: actor.userType, userEmail: actor.email,
      resourceType: 'BID_OPENING_PASSWORD', accessGranted: granted, denialReason, ip: ctx.ip, userAgent: ctx.userAgent, metadata,
    });
  }
}
