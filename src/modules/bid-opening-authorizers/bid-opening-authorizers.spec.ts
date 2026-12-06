import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { BidOpeningAuthorizersService } from './bid-opening-authorizers.service';
import { AuthorizedUserStatus, AuthorizedUserType, PASSWORD_PATTERN } from './enums/bid-opening.enums';
import { hashToken, newToken, sameHash } from './authorized-user-tokens';
import { CreateAuthorizationDto, NewExternalUserDto } from './dto/bid-opening-authorizers.dto';
import { AuthorizedUserSecurityService, GENERIC_RESET_MESSAGE } from '../authorized-user-security/authorized-user-security.service';

describe('Bid opening rules', () => {
  it('needs 3 participants by default, 1 when the minimum is not required, and everyone when all are required', () => {
    const base = { minimumRequiredParticipants: 3, requireMinimumParticipants: true, requireAllAssignedUsers: false };
    expect(BidOpeningAuthorizersService.requiredParticipants(base, 5)).toBe(3);
    expect(BidOpeningAuthorizersService.requiredParticipants({ ...base, requireMinimumParticipants: false }, 5)).toBe(1);
    expect(BidOpeningAuthorizersService.requiredParticipants({ ...base, requireAllAssignedUsers: true }, 5)).toBe(5);
    expect(BidOpeningAuthorizersService.requiredParticipants({ ...base, requireAllAssignedUsers: true }, 2)).toBe(3);
  });

  it('an authorization past its end date is EXPIRED; a revoked one stays INACTIVE', () => {
    expect(BidOpeningAuthorizersService.effectiveStatus({ status: AuthorizedUserStatus.ACTIVE, validUntil: '2020-01-01' }, '2026-12-04')).toBe(AuthorizedUserStatus.EXPIRED);
    expect(BidOpeningAuthorizersService.effectiveStatus({ status: AuthorizedUserStatus.ACTIVE, validUntil: null }, '2026-12-04')).toBe(AuthorizedUserStatus.ACTIVE);
    expect(BidOpeningAuthorizersService.effectiveStatus({ status: AuthorizedUserStatus.INACTIVE, validUntil: null }, '2026-12-04')).toBe(AuthorizedUserStatus.INACTIVE);
  });

  it('tokens are random, only their hash is kept, and comparison is exact', () => {
    const a = newToken();
    const b = newToken();
    expect(a.raw).not.toBe(b.raw);
    expect(a.hash).toBe(hashToken(a.raw));
    expect(a.hash).not.toContain(a.raw);
    expect(sameHash(a.hash, hashToken(a.raw))).toBe(true);
    expect(sameHash(a.hash, b.hash)).toBe(false);
  });

  it('password rule: 10+ characters with upper, lower, digit and symbol', () => {
    expect(PASSWORD_PATTERN.test('Unlock@123')).toBe(true);
    expect(PASSWORD_PATTERN.test('short@1A')).toBe(false);
    expect(PASSWORD_PATTERN.test('alllowercase1!')).toBe(false);
    expect(PASSWORD_PATTERN.test('NoDigitsHere!!')).toBe(false);
    expect(PASSWORD_PATTERN.test('NoSymbols1234')).toBe(false);
  });

  it('validates new external users and the create request', async () => {
    const bad = await validate(plainToInstance(NewExternalUserDto, { fullName: '', email: 'not-an-email' }));
    expect(bad.map((e) => e.property).sort()).toEqual(['email', 'fullName']);
    const ok = plainToInstance(NewExternalUserDto, { fullName: 'David Lee', email: ' David@ABC.com ' });
    expect(await validate(ok)).toHaveLength(0);
    expect(ok.email).toBe('david@abc.com');
    const create = await validate(plainToInstance(CreateAuthorizationDto, { projectId: 'x', minimumRequiredParticipants: 0 }));
    expect(create.map((e) => e.property).sort()).toEqual(['minimumRequiredParticipants', 'projectId']);
  });
});

/** Minimal repository double. */
const repo = (o: Record<string, unknown> = {}) => ({
  findOne: jest.fn(async () => null), find: jest.fn(async () => []), count: jest.fn(async () => 0),
  update: jest.fn(async () => undefined), save: jest.fn(async (x: unknown) => x), create: jest.fn((x: unknown) => x), ...o,
});

describe('BidOpeningAuthorizersService — external users', () => {
  const ORG = 'org-1';
  function setup(externalUsers: any[], accounts: any[] = []) {
    const userRepo = repo({
      find: jest.fn(async (o: any) => (o.where.is_internal === 0 ? externalUsers : [])),
    });
    const svc = Object.create(BidOpeningAuthorizersService.prototype);
    Object.assign(svc, { userRepo, accountRepo: repo({ find: jest.fn(async () => accounts) }), userAuthRepo: repo() });
    return svc as BidOpeningAuthorizersService;
  }
  const u = (id: string, o: Record<string, unknown> = {}) => ({
    id, first_name: id, last_name: '', email: `${id}@x.test`, is_active: 1, is_deleted: false, is_internal: 0, is_email_verified: true,
    position: null, role: { name: 'Vendor' }, ...o,
  });

  it('lists every active external user of the organization, plus invited ones still pending activation', async () => {
    const svc = setup(
      [u('mgmt'), u('off', { is_active: 0 }), u('pending', { is_active: 0, is_email_verified: false }), u('unverified', { is_email_verified: false })],
      [{ userId: 'pending', activatedAt: null, companyName: 'Audit Co', designation: 'Auditor' }],
    );
    const { external } = await svc.eligibleUsers(ORG, null);
    const byId = Object.fromEntries(external.map((e) => [e.id, e]));
    expect(Object.keys(byId).sort()).toEqual(['mgmt', 'pending', 'unverified']);
    expect(byId.mgmt).toMatchObject({ accountActive: true, roleName: 'Vendor', companyName: null });
    expect(byId.pending).toMatchObject({ accountActive: false, companyName: 'Audit Co' });
    expect(byId.unverified.accountActive).toBe(false);
  });

  it('accepts a selected external user only if external, active (or pending activation) and in the organization', async () => {
    const svc = setup([]) as any;
    const run = (users: any[], accounts: any[] = []) => svc.resolvePeople(
      { find: jest.fn(async (entity: any) => (entity.name === 'User' ? users : accounts)) }, ORG, { externalUserIds: ['a'] }, {},
    );
    await expect(run([u('a')])).resolves.toEqual([expect.objectContaining({ type: AuthorizedUserType.EXTERNAL })]);
    await expect(run([])).rejects.toThrow(/not found/);
    await expect(run([u('a', { is_internal: 1 })])).rejects.toThrow(/internal user/);
    await expect(run([u('a', { is_active: 0 })])).rejects.toThrow(/not an active user/);
    await expect(run([u('a', { is_active: 0 })], [{ userId: 'a', activatedAt: null }])).resolves.toHaveLength(1);
  });
});

describe('AuthorizedUserSecurityService', () => {
  const logger = { log: jest.fn(), error: jest.fn(), warn: jest.fn() };
  function setup(account: Record<string, unknown> | null = null, user: Record<string, unknown> | null = null) {
    const emails: unknown[] = [];
    const svc = new AuthorizedUserSecurityService(
      repo({ findOne: jest.fn(async () => account) }) as any,
      repo({ findOne: jest.fn(async () => user) }) as any,
      repo() as any, repo() as any,
      { transaction: jest.fn(async (fn: any) => fn({ update: jest.fn(), save: jest.fn(), create: (_e: unknown, v: unknown) => v })) } as any,
      { sendEmail: jest.fn(async (m: unknown) => { emails.push(m); return true; }) } as any,
      logger as any,
    );
    return { svc, emails };
  }

  it('an invalid or expired activation token is refused; a weak or mismatched password is refused first', async () => {
    const { svc } = setup(null);
    await expect(svc.activate('x'.repeat(43), 'Strong@Pass12', 'Strong@Pass12')).rejects.toThrow(/invalid or has expired/);
    await expect(svc.activate('x'.repeat(43), 'weak', 'weak')).rejects.toThrow(/at least 10 characters/);
    await expect(svc.activate('x'.repeat(43), 'Strong@Pass12', 'Strong@Pass13')).rejects.toThrow(/do not match/);
    const expired = setup({ id: 'a', userId: 'u', activationTokenExpiry: new Date(Date.now() - 1000), user: { id: 'u', is_deleted: false } });
    expect((await expired.svc.checkActivation('x'.repeat(43))).valid).toBe(false);
  });

  it('forgot-password answers the same whether or not the email has an account', async () => {
    const none = setup(null, null);
    expect((await none.svc.forgotPassword('nobody@x.com')).message).toBe(GENERIC_RESET_MESSAGE);
    expect(none.emails).toHaveLength(0);
    const active = setup(
      { id: 'a', userId: 'u', activatedAt: new Date(), resetRequestCount: 0, resetWindowStartedAt: null },
      { id: 'u', email: 'ext@x.com', first_name: 'Ext', is_active: 1, is_deleted: false, password: 'h' },
    );
    expect((await active.svc.forgotPassword('ext@x.com')).message).toBe(GENERIC_RESET_MESSAGE);
    expect(active.emails).toHaveLength(1);
    const html = (active.emails[0] as { html: string }).html;
    expect(html).toContain('/authorized-user/reset-password?token=');
  });

  it('change password: a wrong current password is refused and counted', async () => {
    const hash = await bcrypt.hash('Current@Pass1', 4);
    const { svc } = setup({ id: 'a', userId: 'u', failedAttempts: 0, user: { id: 'u', password: hash } });
    await expect(svc.changePassword('u', 'Wrong@Pass11', 'New@Password1', 'New@Password1')).rejects.toBeInstanceOf(BadRequestException);
    expect((svc as any).accountRepo.update).toHaveBeenCalledWith({ id: 'a' }, expect.objectContaining({ failedAttempts: 1 }));
  });

  it('the profile never contains a password or token', async () => {
    const { svc } = setup({
      id: 'a', userId: 'u', companyName: 'ABC', designation: 'Inspector', country: 'AE', activatedAt: new Date(), lockedUntil: null,
      activationTokenHash: 'h1', resetTokenHash: 'h2', user: { id: 'u', email: 'e@x.com', first_name: 'E', is_active: 1, password: 'hash' },
    });
    const p = await svc.profile('u');
    const json = JSON.stringify(p);
    expect(json).not.toMatch(/password"|hash|token/i);
    expect(p).toMatchObject({ email: 'e@x.com', organization: 'ABC', userType: 'EXTERNAL', accountStatus: 'ACTIVE' });
  });

  it('only authorized bid opener accounts may change their password here', async () => {
    const { svc } = setup(null);
    await expect(svc.changePassword('u', 'a', 'b', 'b')).rejects.toBeInstanceOf(ForbiddenException);
  });
});

// Keep the imported error types referenced (used by the expectations above).
void ConflictException;
