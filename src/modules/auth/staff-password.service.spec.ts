import * as bcrypt from 'bcrypt';
import { BadRequestException, ForbiddenException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { STAFF_RESET_MESSAGE, StaffPasswordService } from './staff-password.service';
import { PasswordResetLink, PasswordResetPurpose } from './entity/password-reset-link.entity';
import { AuthService } from './auth.service';
import { User } from '../user/entity/user.entity';
import { RefreshToken } from '../user/entity/refresh-token.entity';
import { PasswordArchive } from '../user/entity/password-archive.entity';
import { hashToken } from 'src/common/security/secure-tokens';

const ORG = 'org-1';
const ADMIN = { organizationId: ORG, role: 'OrganizationAdmin', userId: 'admin-id', name: 'Asha Admin' };
const GOOD = 'Fresh#Password12';

function staff(overrides: Partial<User> = {}): User {
  return {
    id: 'user-id', uguid: 'u-1', email: 'sam@example.com', first_name: 'Sam', last_name: 'Lee', password: 'old-hash',
    organizationId: ORG, is_active: 1, is_email_verified: true, is_deleted: false, failed_login_attempts: 0, locked_until: null,
    ...overrides,
  } as User;
}

/** A transaction manager that records every write. */
function fakeManager() {
  const writes: Array<{ op: string; entity: unknown; where?: unknown; values: any }> = [];
  const manager = {
    writes,
    claimResult: 1,
    create: (_e: unknown, v: any) => v,
    save: jest.fn(async (entity: unknown, values: any) => { writes.push({ op: 'save', entity, values }); return values; }),
    update: jest.fn(async (entity: unknown, where: any, values: any) => {
      writes.push({ op: 'update', entity, where, values });
      // The claim of a link (id + usedAt IS NULL) reports whether it was still unused.
      return { affected: entity === PasswordResetLink && where?.id ? manager.claimResult : 1 };
    }),
  };
  return manager;
}

function setup(user: User | null = staff(), opts: { authorized?: boolean; recentLinks?: number; link?: Partial<PasswordResetLink> | null; archive?: string[] } = {}) {
  const manager = fakeManager();
  const userRepo = { findOne: jest.fn(async () => user) };
  const archiveRepo = { find: jest.fn(async () => (opts.archive ?? []).map((password) => ({ password }))) };
  const linkRepo = {
    count: jest.fn(async () => opts.recentLinks ?? 0),
    findOne: jest.fn(async () => (opts.link === null ? null : opts.link ? { user, ...opts.link } : null)),
  };
  const dataSource = {
    transaction: jest.fn(async (cb: (m: unknown) => Promise<unknown>) => cb(manager)),
    getRepository: jest.fn(() => ({ count: jest.fn(async () => (opts.authorized ? 1 : 0)) })),
  };
  const emailService = { sendEmail: jest.fn(async (_mail: any) => true) };
  const logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
  const svc = new StaffPasswordService(userRepo as never, archiveRepo as never, linkRepo as never, dataSource as never, emailService as never, logger as never);
  return { svc, manager, userRepo, linkRepo, emailService, logger };
}

describe('StaffPasswordService — forgot password', () => {
  beforeEach(() => { process.env.FRONTEND_URL = 'https://app.example.com/'; });

  it('emails a single-use link, stores only its hash and retires older links', async () => {
    const { svc, manager, emailService } = setup();
    const r = await svc.requestReset(' Sam@Example.com ', '10.0.0.1');
    expect(r.message).toBe(STAFF_RESET_MESSAGE);

    const mail = emailService.sendEmail.mock.calls[0][0];
    const url = /https:\/\/app\.example\.com\/auth\/reset-password\?token=([\w-]+)/.exec(mail.html)!;
    expect(url).toBeTruthy();
    const raw = decodeURIComponent(url[1]);
    expect(mail.redact).toContain(raw);

    const saved = manager.writes.find((w) => w.op === 'save' && w.entity === PasswordResetLink)!.values;
    expect(saved.tokenHash).toBe(hashToken(raw));
    expect(JSON.stringify(saved)).not.toContain(raw);
    expect(saved.purpose).toBe(PasswordResetPurpose.SELF_SERVICE);
    const minutes = (saved.expiresAt.getTime() - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(29);
    expect(minutes).toBeLessThanOrEqual(30);
    // Older unused links stop working before the new one is saved.
    expect(manager.writes[0]).toMatchObject({ op: 'update', entity: PasswordResetLink, values: { usedAt: expect.any(Date) } });
  });

  it('answers the same way and sends nothing for unknown, disabled, unverified or bid opener accounts', async () => {
    for (const s of [setup(null), setup(staff({ is_active: 0 })), setup(staff({ is_email_verified: false })), setup(staff(), { authorized: true })]) {
      await expect(s.svc.requestReset('sam@example.com', null)).resolves.toEqual({ message: STAFF_RESET_MESSAGE });
      expect(s.emailService.sendEmail).not.toHaveBeenCalled();
    }
  });

  it('sends at most 3 links per hour', async () => {
    const { svc, emailService, logger } = setup(staff(), { recentLinks: 3 });
    await expect(svc.requestReset('sam@example.com', null)).resolves.toEqual({ message: STAFF_RESET_MESSAGE });
    expect(emailService.sendEmail).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalled();
  });
});

describe('StaffPasswordService — reset with the link', () => {
  const openLink = { id: 'link-1', usedAt: null, expiresAt: new Date(Date.now() + 600_000), purpose: PasswordResetPurpose.SELF_SERVICE };

  it('sets the password once: archives the old hash, clears the lockout, retires links, ends sessions, confirms by email', async () => {
    const { svc, manager, emailService } = setup(staff({ failed_login_attempts: 3 }), { link: openLink });
    await svc.resetPassword('t'.repeat(43), GOOD, GOOD);

    expect(manager.writes.find((w) => w.entity === PasswordArchive)!.values).toMatchObject({ password: 'old-hash', userId: 'user-id' });
    const userWrite = manager.writes.find((w) => w.entity === User)!.values;
    expect(await bcrypt.compare(GOOD, userWrite.password)).toBe(true);
    expect(userWrite).toMatchObject({ failed_login_attempts: 0, locked_until: null });
    expect(manager.writes.find((w) => w.entity === RefreshToken)).toMatchObject({ where: { userId: 'user-id', isRevoked: false }, values: { isRevoked: true } });
    expect(manager.writes[0]).toMatchObject({ entity: PasswordResetLink, where: { id: 'link-1' } });
    expect(emailService.sendEmail.mock.calls[0][0].subject).toBe('Your Password Was Changed');
  });

  it('refuses a used, expired or unknown link, and a link claimed by a concurrent request', async () => {
    for (const link of [null, { ...openLink, usedAt: new Date() }, { ...openLink, expiresAt: new Date(Date.now() - 1000) }]) {
      const { svc } = setup(staff(), { link });
      await expect(svc.resetPassword('t'.repeat(43), GOOD, GOOD)).rejects.toThrow('invalid or has expired');
    }
    const raced = setup(staff(), { link: openLink });
    raced.manager.claimResult = 0;
    await expect(raced.svc.resetPassword('t'.repeat(43), GOOD, GOOD)).rejects.toThrow(BadRequestException);
    expect(raced.manager.writes.find((w) => w.entity === User)).toBeUndefined();
  });

  it('enforces the password rule, the confirmation and the history', async () => {
    const weak = setup(staff(), { link: openLink });
    await expect(weak.svc.resetPassword('t'.repeat(43), 'password1', 'password1')).rejects.toThrow('at least 10 characters');
    await expect(weak.svc.resetPassword('t'.repeat(43), GOOD, GOOD + 'x')).rejects.toThrow('do not match');
    const reused = setup(staff(), { link: openLink, archive: [await bcrypt.hash(GOOD, 4)] });
    await expect(reused.svc.resetPassword('t'.repeat(43), GOOD, GOOD)).rejects.toThrow('not used recently');
  });
});

describe('StaffPasswordService — administrator reset', () => {
  beforeEach(() => { process.env.FRONTEND_URL = 'https://app.example.com'; });

  it('makes the old password unusable, ends sessions and emails a 24-hour set-password link — no password in the email', async () => {
    const { svc, manager, emailService } = setup();
    const r = await svc.adminReset('u-1', ADMIN);

    expect(manager.writes.find((w) => w.entity === PasswordArchive)!.values.password).toBe('old-hash');
    const newHash = manager.writes.find((w) => w.entity === User)!.values.password;
    expect(await bcrypt.compare('Welcome@123', newHash)).toBe(false);
    expect(manager.writes.find((w) => w.entity === RefreshToken)!.values).toEqual({ isRevoked: true });
    const link = manager.writes.find((w) => w.op === 'save' && w.entity === PasswordResetLink)!.values;
    expect(link).toMatchObject({ purpose: PasswordResetPurpose.ADMIN, requestedBy: 'Asha Admin' });
    expect((link.expiresAt.getTime() - Date.now()) / 3_600_000).toBeCloseTo(24, 1);

    const mail = emailService.sendEmail.mock.calls[0][0];
    expect(mail.to).toBe('sam@example.com');
    expect(mail.html).toContain('Asha Admin');
    expect(mail.html).toContain('https://app.example.com/auth/reset-password?token=');
    expect(mail.html).not.toMatch(/Welcome@123|temporary password/i);
    expect(r).toMatchObject({ emailSent: true });
  });

  it('keeps the reset and reports emailSent=false when the email cannot be sent', async () => {
    const { svc, emailService, logger } = setup();
    emailService.sendEmail.mockRejectedValueOnce(new Error('SMTP down'));
    const r = await svc.adminReset('u-1', ADMIN);
    expect(r.emailSent).toBe(false);
    expect(r.message).toContain('reset again');
    expect(logger.error).toHaveBeenCalled();
  });

  it('applies the same guards as before', async () => {
    await expect(setup(null).svc.adminReset('x', ADMIN)).rejects.toThrow(NotFoundException);
    await expect(setup(staff({ organizationId: 'org-2' })).svc.adminReset('u-1', ADMIN)).rejects.toThrow(ForbiddenException);
    await expect(setup(staff({ organizationId: 'org-2' })).svc.adminReset('u-1', { ...ADMIN, role: 'SuperAdmin' })).resolves.toMatchObject({ emailSent: true });
    await expect(setup(staff({ id: 'admin-id' })).svc.adminReset('u-1', ADMIN)).rejects.toThrow('Change Password');
    await expect(setup(staff({ is_active: 0 })).svc.adminReset('u-1', ADMIN)).rejects.toThrow('active, verified');
    await expect(setup(staff(), { authorized: true }).svc.adminReset('u-1', ADMIN)).rejects.toThrow('authorized bid opener');
  });
});

describe('AuthService.login — enumeration and lockout', () => {
  async function login(user: User | null, password: string, authorizedAccount: unknown = null) {
    const userRepo = {
      findOne: jest.fn(async () => user),
      update: jest.fn(async () => ({ affected: 1 })),
      save: jest.fn(async (u: unknown) => u),
      manager: { findOne: jest.fn(async () => authorizedAccount), update: jest.fn(async () => ({ affected: 1 })) },
    };
    const tokenService = { generateTokens: jest.fn(async () => ({ access_token: 'a' })) };
    const history = { recordLogin: jest.fn(async () => undefined) };
    const logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
    const svc = new (AuthService as any)(userRepo, {}, {}, {}, {}, {}, {}, tokenService, {}, {}, {}, {}, history, logger);
    const req = { ip: '1.1.1.1', headers: { 'user-agent': 'jest' }, protocol: 'https', get: () => 'x' };
    const result = await svc.login({ email: 'sam@example.com', password }, req).catch((e: Error) => e);
    return { result, userRepo, logger };
  }

  it('answers an unknown email exactly like a wrong password', async () => {
    const unknown = (await login(null, 'x')).result as UnauthorizedException;
    const wrong = (await login(staff({ password: await bcrypt.hash(GOOD, 4) }), 'nope')).result as UnauthorizedException;
    expect(unknown).toBeInstanceOf(UnauthorizedException);
    expect(unknown.message).toBe(wrong.message);
  });

  it('locks a staff account after 5 wrong passwords and refuses even the right one while locked', async () => {
    const hash = await bcrypt.hash(GOOD, 4);
    const fourth = await login(staff({ password: hash, failed_login_attempts: 3 }), 'nope');
    expect(fourth.userRepo.update).toHaveBeenCalledWith({ id: 'user-id' }, { failed_login_attempts: 4, locked_until: null });
    const fifth = await login(staff({ password: hash, failed_login_attempts: 4 }), 'nope');
    expect(fifth.userRepo.update).toHaveBeenCalledWith({ id: 'user-id' }, { failed_login_attempts: 0, locked_until: expect.any(Date) });
    expect((fifth.result as Error).message).toContain('locked');
    expect(fifth.logger.warn).toHaveBeenCalled();

    const locked = await login(staff({ password: hash, locked_until: new Date(Date.now() + 60_000) }), GOOD);
    expect((locked.result as Error).message).toContain('locked');
  });

  it('clears the counter on success and only then reveals a disabled account', async () => {
    const hash = await bcrypt.hash(GOOD, 4);
    const ok = await login(staff({ password: hash, failed_login_attempts: 2 }), GOOD);
    expect(ok.result).toEqual({ access_token: 'a' });
    expect(ok.userRepo.update).toHaveBeenCalledWith({ id: 'user-id' }, { failed_login_attempts: 0, locked_until: null });

    const disabledWrong = await login(staff({ password: hash, is_active: 0 }), 'nope');
    expect((disabledWrong.result as Error).message).toBe('Email or password is incorrect.');
    const disabledRight = await login(staff({ password: hash, is_active: 0 }), GOOD);
    expect((disabledRight.result as Error).message).toContain('disabled');
  });
});
