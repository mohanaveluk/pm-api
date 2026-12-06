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
import { bidOpeningOtpSubject, bidOpeningOtpTemplate } from 'src/shared/email/templates/bid-opening-authorizer-templates';
import { User } from '../user/entity/user.entity';
import { RfqAccessAuditService, AccessContext } from '../rfq-access-audit/rfq-access-audit.service';
import { RfqAccessEvent } from '../rfq-access-audit/rfq-access-audit.enums';
import { BidOpeningCredential } from './entities/bid-opening-credential.entity';
import { BidOpeningAuthorizedUser } from './entities/bid-opening-authorized-user.entity';
import { AuthorizedUserStatus } from './enums/bid-opening.enums';
import { LOCKOUT_MINUTES, MAX_FAILED_ATTEMPTS } from '../../common/security/password-policy';
import { addMinutes, sameHash } from '../../common/security/secure-tokens';

/** One-time code: lifetime, wrong tries per code, gap between sends, sends per hour. */
export const OTP_MINUTES = 10;
export const MAX_OTP_ATTEMPTS = 5;
export const OTP_RESEND_SECONDS = 60;
export const MAX_OTP_PER_HOUR = 5;

export interface PasswordActor { userId: string; email: string; name: string; organizationId: string; userType: string }

export interface BidPasswordStatusDto {
  /** The user has validated (once) — they authorize openings with their sign-in password. */
  validated: boolean;
  validatedAt: Date | null;
  /** Too many wrong passwords at bid opening: authorizing is paused until lockedUntil. */
  locked: boolean;
  lockedUntil: Date | null;
  /** When another code may be requested (null = now). */
  resendAvailableAt: Date | null;
  /** The address codes go to, masked (a***@example.com). */
  maskedEmail: string;
}

export type PasswordCheck = 'ok' | 'wrong' | 'locked' | 'not-validated';

export const maskEmail = (email: string): string => {
  const [name, domain] = (email ?? '').split('@');
  if (!domain) return '***';
  return `${name.slice(0, 1)}${'*'.repeat(Math.max(2, Math.min(name.length - 1, 6)))}@${domain}`;
};

/**
 * Bid opening authorization with the user's own sign-in password.
 *
 * - Validate User (once): a 6-digit code is sent to the signed-in user's own
 *   email and verified — this proves the mailbox before the user may authorize
 *   any opening. No separate bid-opening password is set (users found a second
 *   password too much work).
 * - Authorizing an opening: the user re-enters their sign-in password, checked
 *   against the stored bcrypt hash of their account. Never logged or audited.
 * - Wrong passwords at bid opening lock authorizing for LOCKOUT_MINUTES after
 *   MAX_FAILED_ATTEMPTS (a counter of its own; sign-in is not affected).
 * - Users who had set the earlier Bid Opening Authorization Password went
 *   through the same email code, so they count as validated.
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

  static isValidated(c: Pick<BidOpeningCredential, 'validatedAt' | 'passwordHash'> | null | undefined): boolean {
    return !!(c?.validatedAt || c?.passwordHash);
  }

  async status(actor: PasswordActor): Promise<BidPasswordStatusDto> {
    await this.assertBidOpener(actor);
    const c = await this.credentialRepo.findOne({ where: { userId: actor.userId } });
    const now = new Date();
    const locked = !!c?.lockedUntil && c.lockedUntil > now;
    const resendAt = c?.otpSentAt ? new Date(c.otpSentAt.getTime() + OTP_RESEND_SECONDS * 1000) : null;
    return {
      validated: BidOpeningPasswordService.isValidated(c),
      validatedAt: c?.validatedAt ?? c?.passwordSetAt ?? null,
      locked,
      lockedUntil: locked ? c!.lockedUntil : null,
      resendAvailableAt: resendAt && resendAt > now ? resendAt : null,
      maskedEmail: maskEmail(actor.email),
    };
  }

  /** Validate User, step 1: sends a one-time code to the signed-in user's own email. */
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
    });
    let delivered = false;
    try {
      delivered = !!(await this.emailService.sendEmail({
        to: actor.email,
        cc: process.env.CC_EMAILS?.split(',').map((s) => s.trim()).filter(Boolean),
        subject: bidOpeningOtpSubject(),
        html: bidOpeningOtpTemplate({ recipientName: actor.name, code, expiresInMinutes: OTP_MINUTES, purpose: 'validate' }),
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

  /** Validate User, step 2: a correct code is used up and the user is validated for good. */
  async verifyOtp(actor: PasswordActor, code: string, ctx: AccessContext): Promise<BidPasswordStatusDto> {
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
      await manager.update(BidOpeningCredential, { id: c.id }, {
        otpHash: null, otpExpiresAt: null, otpAttempts: 0, validatedAt: c.validatedAt ?? now,
      });
      return { ok: true as const };
    });
    if (!outcome.ok) {
      await this.auditEvent(actor, RfqAccessEvent.OTP_FAILED, ctx, false, outcome.reason === 'wrong' ? 'Wrong code' : outcome.reason === 'spent' ? 'Too many wrong codes' : 'No valid code');
      throw new BadRequestException(outcome.reason === 'wrong'
        ? 'The code is incorrect.'
        : outcome.reason === 'spent'
          ? 'Too many wrong codes — request a new code.'
          : 'The code has expired or was already used — request a new code.');
    }
    await this.auditEvent(actor, RfqAccessEvent.OTP_VERIFIED, ctx, true, null, { purpose: 'VALIDATE_USER' });
    this.logger.log(`Bid opener ${actor.userId} validated`, BidOpeningPasswordService.name);
    return this.status(actor);
  }

  /**
   * Checks the user's SIGN-IN password for a bid opening (the user must have
   * validated first). Wrong passwords count towards the bid-opening lockout;
   * a correct one clears it.
   */
  async check(userId: string, password: string): Promise<PasswordCheck> {
    const c = await this.credentialRepo.findOne({ where: { userId } });
    if (!c || !BidOpeningPasswordService.isValidated(c)) return 'not-validated';
    const now = new Date();
    if (c.lockedUntil && c.lockedUntil > now) return 'locked';
    const user = await this.userRepo.findOne({ where: { id: userId }, select: { id: true, password: true } });
    if (password && user?.password && await bcrypt.compare(password, user.password)) {
      await this.credentialRepo.update({ id: c.id }, { failedAttempts: 0, lockedUntil: null, lastAuthorizedAt: now });
      return 'ok';
    }
    const failed = (c.failedAttempts ?? 0) + 1;
    const lock = failed >= MAX_FAILED_ATTEMPTS;
    await this.credentialRepo.update({ id: c.id }, {
      failedAttempts: lock ? 0 : failed,
      lockedUntil: lock ? addMinutes(now, LOCKOUT_MINUTES) : null,
    });
    if (lock) this.logger.warn(`Bid opening authorization of user ${userId} locked after ${failed} wrong passwords`);
    return lock ? 'locked' : 'wrong';
  }

  async isUserValidated(userId: string): Promise<boolean> {
    return BidOpeningPasswordService.isValidated(
      await this.credentialRepo.findOne({ where: { userId }, select: { id: true, passwordHash: true, validatedAt: true } }),
    );
  }

  /** Only users holding a bid-opening authorization (any project of their organization) validate. */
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
