import { BadRequestException, ConflictException, ForbiddenException, HttpException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { BidOpeningSessionService, biddingClosed } from './bid-opening-session.service';
import { BidOpeningPasswordService, MAX_OTP_ATTEMPTS, MAX_OTP_PER_HOUR, maskEmail } from './bid-opening-password.service';
import { AuthorizationStatus, AuthorizedUserStatus, AuthorizedUserType, BidOpeningSessionStatus } from './enums/bid-opening.enums';
import { BidOpeningSession } from './entities/bid-opening-session.entity';
import { BidOpeningSessionParticipant } from './entities/bid-opening-session-participant.entity';
import { BidOpeningAuthorizedUser } from './entities/bid-opening-authorized-user.entity';
import { Rfq } from '../request-for-quotation/entities/rfq.entity';
import { RfqAccessAuditService } from '../rfq-access-audit/rfq-access-audit.service';
import { RfqAccessEvent } from '../rfq-access-audit/rfq-access-audit.enums';
import { WorkflowAction } from '../workflow-tracking/enums/workflow-tracking.enums';
import { RfqService } from '../request-for-quotation/rfq.service';
import { RfqVendorResponseService } from '../request-for-quotation/rfq-vendor-response.service';
import { RfqNdaScope } from '../request-for-quotation/enums/rfq.enums';

const ORG = 'org-1';
const logger = { log: jest.fn(), error: jest.fn(), warn: jest.fn() };
const repo = (o: Record<string, unknown> = {}) => ({
  findOne: jest.fn(async () => null), find: jest.fn(async () => []), count: jest.fn(async () => 0),
  update: jest.fn(async () => undefined), save: jest.fn(async (x: unknown) => x), create: jest.fn((x: unknown) => x), ...o,
});

// ── Sealed-bid / type rules ─────────────────────────────────────────

describe('RFQ sealed bid and type of bid', () => {
  it('Sealed Bid only with Commercial or Technical and Commercial', () => {
    expect(() => RfqService.assertSealedType(true, RfqNdaScope.COMMERCIAL)).not.toThrow();
    expect(() => RfqService.assertSealedType(true, RfqNdaScope.TECHNICAL_AND_COMMERCIAL)).not.toThrow();
    expect(() => RfqService.assertSealedType(true, RfqNdaScope.TECHNICAL)).toThrow(/Sealed Bid is allowed only/);
    expect(() => RfqService.assertSealedType(true, RfqNdaScope.BUDGETARY)).toThrow(BadRequestException);
    expect(() => RfqService.assertSealedType(false, RfqNdaScope.TECHNICAL)).not.toThrow();
    expect(() => RfqService.assertSealedType(true, null)).not.toThrow(); // type chosen later; issue blocks it
  });

  it('a Technical response may not carry any commercial value', () => {
    expect(RfqVendorResponseService.carriesPrices({ items: [{ id: 'i', bidStatus: 'BID' as any, unitPrice: null }] } as any)).toBe(false);
    expect(RfqVendorResponseService.carriesPrices({ items: [{ id: 'i', unitPrice: 10 }] } as any)).toBe(true);
    expect(RfqVendorResponseService.carriesPrices({ items: [{ id: 'i', exchangeRate: 1.1 }] } as any)).toBe(true);
    expect(RfqVendorResponseService.carriesPrices({ quotedCurrency: 'EUR' } as any)).toBe(true);
    expect(RfqVendorResponseService.carriesPrices({ otherCharges: [{ title: 'Freight', amount: 5 }] } as any)).toBe(true);
    expect(RfqVendorResponseService.carriesPrices({ quotedCurrency: '', otherCharges: [] } as any)).toBe(false);
  });

  it('bids open only after the bid closing day', () => {
    expect(biddingClosed('2026-12-03', '2026-12-04')).toBe(true);
    expect(biddingClosed('2026-12-04', '2026-12-04')).toBe(false);
    expect(biddingClosed(null, '2026-12-04')).toBe(false);
  });
});

// ── Audit ───────────────────────────────────────────────────────────

describe('RfqAccessAuditService', () => {
  it('drops secrets and prices from metadata', () => {
    expect(RfqAccessAuditService.safeMetadata({ authorizedCount: 2, password: 'x', otpCode: '1', resetTicket: 't', unitPrice: 5, quotedTotal: 9 }))
      .toEqual({ authorizedCount: 2 });
    expect(RfqAccessAuditService.safeMetadata({ token: 'x' })).toBeNull();
  });

  it('only inserts, and never throws', async () => {
    const insert = jest.fn(async () => { throw new Error('db down'); });
    const r = { ...repo(), insert };
    const svc = new RfqAccessAuditService(r as any, logger as any);
    await expect(svc.record({ organizationId: ORG, eventType: RfqAccessEvent.RFQ_OPENED })).resolves.toBeUndefined();
    expect(insert).toHaveBeenCalled();
    expect(r.update).not.toHaveBeenCalled();
  });
});

// ── Bid Opening Authorization Password ──────────────────────────────

describe('BidOpeningPasswordService', () => {
  const actor = { userId: 'u1', email: 'opener@x.test', name: 'Opener', organizationId: ORG, userType: 'INTERNAL' };
  const ctx = { ip: '127.0.0.1', userAgent: 'jest' };
  beforeAll(() => { process.env.BID_OPENING_OTP_KEY = 'test-key-only-for-specs'; });

  function setup(opts: { grants?: number; cred?: Record<string, unknown>; loginHash?: string; mailOk?: boolean } = {}) {
    const cred: Record<string, any> = { id: 'c1', userId: 'u1', passwordHash: null, failedAttempts: 0, lockedUntil: null, otpAttempts: 0, otpRequestCount: 0, ...(opts.cred ?? {}) };
    const merge = async (_w: unknown, patch: Record<string, unknown>) => { Object.assign(cred, patch); };
    const credentialRepo = repo({ findOne: jest.fn(async () => cred), update: jest.fn(merge) });
    const manager = { findOne: jest.fn(async () => cred), update: jest.fn(async (_e: unknown, w: unknown, p: Record<string, unknown>) => merge(w, p)) };
    const email = { sendEmail: jest.fn(async () => opts.mailOk !== false) };
    const audit = { record: jest.fn(async () => undefined) };
    const svc = new BidOpeningPasswordService(
      credentialRepo as any,
      repo({ count: jest.fn(async () => opts.grants ?? 1) }) as any,
      repo({ findOne: jest.fn(async () => ({ id: 'u1', password: opts.loginHash ?? null })) }) as any,
      { transaction: jest.fn(async (cb: (m: unknown) => unknown) => cb(manager)) } as any,
      logger as any, email as any, audit as any,
    );
    return { svc, cred, email, audit };
  }

  it('is only for authorized bid openers', async () => {
    await expect(setup({ grants: 0 }).svc.requestOtp(actor, ctx)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('emails a 6-digit code to the user only, keeping a keyed hash — never the code', async () => {
    const { svc, cred, email, audit } = setup();
    const res = await svc.requestOtp(actor, ctx);
    const mail = (email.sendEmail.mock.calls[0] as unknown[])[0] as any;
    const code = mail.redact[0];
    expect(code).toMatch(/^\d{6}$/);
    expect(mail).toMatchObject({ to: 'opener@x.test', confidential: true });
    expect(mail.html).toContain(code);
    expect(cred.otpHash).toMatch(/^[0-9a-f]{64}$/);
    expect(cred.otpHash).not.toContain(code);
    expect(res.maskedEmail).toBe(maskEmail('opener@x.test'));
    expect(JSON.stringify(audit.record.mock.calls)).not.toContain(code);
  });

  it('limits resends (60 s gap) and codes per hour', async () => {
    const { svc } = setup({ cred: { otpSentAt: new Date() } });
    await expect(svc.requestOtp(actor, ctx)).rejects.toBeInstanceOf(HttpException);
    const hourly = setup({ cred: { otpSentAt: new Date(Date.now() - 120_000), otpWindowStartedAt: new Date(Date.now() - 600_000), otpRequestCount: MAX_OTP_PER_HOUR } });
    await expect(hourly.svc.requestOtp(actor, ctx)).rejects.toThrow(/Too many codes/);
  });

  it('Validate User: a wrong code counts; the last allowed wrong code burns it; a right code validates the user for good', async () => {
    const { svc, cred, email } = setup();
    await svc.requestOtp(actor, ctx);
    const mail = (email.sendEmail.mock.calls[0] as unknown[])[0] as any;
    expect(mail.html).toContain('validate your account');
    const code = mail.redact[0] as string;
    const wrong = code === '000000' ? '000001' : '000000';
    await expect(svc.verifyOtp(actor, wrong, ctx)).rejects.toThrow(/incorrect/);
    expect(cred.otpAttempts).toBe(1);
    const status = await svc.verifyOtp(actor, code, ctx);
    expect(status.validated).toBe(true);
    expect(cred.validatedAt).toBeInstanceOf(Date);
    expect(cred.otpHash).toBeNull();
    expect(cred.passwordHash).toBeNull(); // no second password is ever set
    await expect(svc.verifyOtp(actor, code, ctx)).rejects.toThrow(/expired or was already used/);

    const burnt = setup();
    await burnt.svc.requestOtp(actor, ctx);
    for (let i = 1; i < MAX_OTP_ATTEMPTS; i++) await expect(burnt.svc.verifyOtp(actor, 'x', ctx)).rejects.toThrow(/incorrect/);
    await expect(burnt.svc.verifyOtp(actor, 'x', ctx)).rejects.toThrow(/Too many wrong codes/);
    expect(burnt.cred.otpHash).toBeNull();
  });

  it('an expired code is refused', async () => {
    const { svc, cred, email } = setup();
    await svc.requestOtp(actor, ctx);
    const code = ((email.sendEmail.mock.calls[0] as unknown[])[0] as any).redact[0] as string;
    cred.otpExpiresAt = new Date(Date.now() - 1000);
    await expect(svc.verifyOtp(actor, code, ctx)).rejects.toThrow(/expired/);
  });

  it('checks the SIGN-IN password, only for a validated user; locks after 5 wrong passwords; a right one clears the counter', async () => {
    const loginHash = await bcrypt.hash('Login@Pass123', 4);
    expect(await setup({ loginHash }).svc.check('u1', 'Login@Pass123')).toBe('not-validated');
    const { svc, cred } = setup({ loginHash, cred: { validatedAt: new Date() } });
    for (let i = 0; i < 4; i++) expect(await svc.check('u1', 'nope')).toBe('wrong');
    expect(await svc.check('u1', 'nope')).toBe('locked');
    expect(cred.lockedUntil).toBeInstanceOf(Date);
    expect(await svc.check('u1', 'Login@Pass123')).toBe('locked');
    cred.lockedUntil = null;
    expect(await svc.check('u1', 'Login@Pass123')).toBe('ok');
    expect(cred.failedAttempts).toBe(0);
    // Whoever had set the earlier separate password went through the same email code: validated.
    const legacy = setup({ loginHash, cred: { passwordHash: await bcrypt.hash('Old@Bid123', 4) } });
    expect(await legacy.svc.check('u1', 'Old@Bid123')).toBe('wrong');
    expect(await legacy.svc.check('u1', 'Login@Pass123')).toBe('ok');
  }, 60_000);
});

// ── Authorization and quorum release ────────────────────────────────

describe('BidOpeningSessionService.authorize', () => {
  const eligible = (i: number, o: Record<string, unknown> = {}) => ({
    id: `au${i}`, userId: `u${i}`, email: `u${i}@x.test`, userType: AuthorizedUserType.INTERNAL, status: AuthorizedUserStatus.ACTIVE,
    validFrom: '2020-01-01', validUntil: null, user: { id: `u${i}`, first_name: `User${i}`, email: `u${i}@x.test`, is_active: 1, is_deleted: false }, ...o,
  });

  function setup(opts: { rfq?: Record<string, unknown>; users?: unknown[]; check?: string; authorization?: Record<string, unknown> | null; submitted?: string[] } = {}) {
    const rfq = { id: 'r1', organizationId: ORG, projectId: 'p1', sealedBid: true, status: 'ISSUED', bidClosingDate: '2020-01-01', rfqNumber: 'RFQ-1', revisionNo: 0, trackingId: 'T1', ...(opts.rfq ?? {}) };
    const authorization = opts.authorization === null ? null : {
      id: 'auth-1', organizationId: ORG, projectId: 'p1', status: AuthorizationStatus.ACTIVE, validFrom: '2020-01-01', validUntil: null,
      minimumRequiredParticipants: 3, requireMinimumParticipants: true, requireAllAssignedUsers: false, ...(opts.authorization ?? {}),
    };
    const users = opts.users ?? [eligible(1), eligible(2), eligible(3), eligible(4)];
    const sessions: any[] = [];
    const participants: any[] = [];
    const sessionWhere = (w: any) => sessions.filter((s) => (!w.rfqId || s.rfqId === w.rfqId) && (!w.status || s.status === w.status) && (!w.id || s.id === w.id));
    const manager = {
      findOne: jest.fn(async (e: unknown, o: any) => (e === Rfq ? rfq : e === BidOpeningSession ? sessionWhere(o.where)[0] ?? null : null)),
      count: jest.fn(async (e: unknown, o: any) => {
        if (e === BidOpeningSession) return sessionWhere(o.where).length;
        if (e === BidOpeningSessionParticipant) return participants.filter((p) => p.sessionId === o.where.sessionId && p.userId === o.where.userId).length;
        if (e === BidOpeningAuthorizedUser) return users.length;
        return 0;
      }),
      create: jest.fn((_e: unknown, x: unknown) => x),
      save: jest.fn(async (e: unknown, x: any) => {
        if (e === BidOpeningSession) { if (!x.id) { x.id = `s${sessions.length + 1}`; sessions.push(x); } return x; }
        participants.push(x); return x;
      }),
      find: jest.fn(async (_e: unknown, o: any) => participants.filter((p) => p.sessionId === o.where.sessionId)),
    };
    const workflow = { record: jest.fn(async () => undefined) };
    const audit = { record: jest.fn(async () => undefined) };
    const passwords = { check: jest.fn(async () => opts.check ?? 'ok'), isUserValidated: jest.fn(async () => true) };
    const submitted = (opts.submitted ?? ['v1', 'v2', 'v3']).map((id, i) => ({ id, sequence: i + 1, status: 'RESPONDED', vendor: { vendorName: id } }));
    const svc = new BidOpeningSessionService(
      repo({ count: jest.fn(async (o: any) => sessionWhere(o.where).length), findOne: jest.fn(async (o: any) => sessionWhere(o.where)[0] ?? null) }) as any,
      repo({ count: jest.fn(async (o: any) => participants.filter((p) => p.sessionId === o.where.sessionId && p.userId === o.where.userId).length) }) as any,
      repo({ findOne: jest.fn(async () => authorization) }) as any,
      repo({ find: jest.fn(async () => users) }) as any,
      repo() as any,
      repo({ findOneOrFail: jest.fn(async (o: any) => ({ id: o.where.id, first_name: 'Me', email: `${o.where.id}@x.test` })) }) as any,
      repo({ findOne: jest.fn(async () => rfq) }) as any,
      repo({ find: jest.fn(async () => submitted) }) as any,
      { transaction: jest.fn(async (cb: (m: unknown) => unknown) => cb(manager)) } as any,
      logger as any, passwords as any, workflow as any, undefined, audit as any,
    );
    jest.spyOn(svc, 'detail').mockImplementation(async () => ({ stage: sessions.some((s) => s.status === 'OPENED') ? 'OPENED' : 'IN_PROGRESS' }) as any);
    const as = (userId: string) => ({ userId, email: `${userId}@x.test`, name: userId, role: 'ProcurementManager', isInternal: true });
    const events = () => audit.record.mock.calls.map((c) => (c as any[])[0].eventType);
    return { svc, sessions, participants, workflow, audit, passwords, as, events };
  }
  const ctx = { ip: '10.0.0.1', userAgent: 'jest' };

  it('the third distinct authorization releases the prices at once — and only then', async () => {
    const { svc, sessions, workflow, events, as } = setup();
    await svc.authorize(ORG, 'r1', 'pw', as('u1'), ctx, ['v1', 'v3']);
    await svc.authorize(ORG, 'r1', 'pw', as('u2'), ctx);
    expect(sessions[0]).toMatchObject({ status: BidOpeningSessionStatus.IN_PROGRESS, requiredParticipants: 3, selectedVendorIds: ['v1', 'v3'] });
    expect(events()).not.toContain(RfqAccessEvent.PRICES_RELEASED);
    const res = await svc.authorize(ORG, 'r1', 'pw', as('u3'), ctx, ['v3', 'v1']); // the same choice, any order
    expect(res.stage).toBe('OPENED');
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({ status: BidOpeningSessionStatus.OPENED, openedBy: 'u3@x.test' });
    expect(events().filter((e) => e === RfqAccessEvent.PRICES_RELEASED)).toHaveLength(1);
    const actions = workflow.record.mock.calls.map((c) => (c as any[])[0].action);
    expect(actions).toEqual([WorkflowAction.CREATED, WorkflowAction.APPROVED, WorkflowAction.APPROVED, WorkflowAction.APPROVED, WorkflowAction.OPENED]);
    // A fourth authorizer cannot release again.
    await expect(svc.authorize(ORG, 'r1', 'pw', as('u4'), ctx)).rejects.toThrow(/already been opened/);
  });

  it('the first authorizer chooses the submissions; the others authorize that choice only', async () => {
    const { svc, participants, as } = setup();
    await expect(svc.authorize(ORG, 'r1', 'pw', as('u1'), ctx)).rejects.toThrow(/Select the vendor submissions/);
    await expect(svc.authorize(ORG, 'r1', 'pw', as('u1'), ctx, ['v9'])).rejects.toThrow(/submitted a response/);
    await svc.authorize(ORG, 'r1', 'pw', as('u1'), ctx, ['v2']);
    await expect(svc.authorize(ORG, 'r1', 'pw', as('u2'), ctx, ['v1', 'v2'])).rejects.toThrow(/different choice of vendors/);
    expect(participants).toHaveLength(1);
  });

  it('one identity counts once', async () => {
    const { svc, participants, as } = setup();
    await svc.authorize(ORG, 'r1', 'pw', as('u1'), ctx, ['v1']);
    await expect(svc.authorize(ORG, 'r1', 'pw', as('u1'), ctx)).rejects.toThrow(/already authorized/);
    expect(participants).toHaveLength(1);
  });

  it('refuses someone who is not an eligible authorizer of the project (403, audited)', async () => {
    const { svc, events, passwords, as } = setup();
    await expect(svc.authorize(ORG, 'r1', 'pw', as('stranger'), ctx)).rejects.toBeInstanceOf(ForbiddenException);
    expect(events()).toEqual([RfqAccessEvent.UNAUTHORIZED_ACCESS]);
    expect(passwords.check).not.toHaveBeenCalled();
  });

  it('refuses an inactive or expired authorizer', async () => {
    const { svc, as } = setup({ users: [eligible(1, { validUntil: '2020-06-01' }), eligible(2), eligible(3), eligible(4)] });
    await expect(svc.authorize(ORG, 'r1', 'pw', as('u1'), ctx)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('refuses a non-sealed RFQ, before the bid closing day is over, and without an active authorization', async () => {
    await expect(setup({ rfq: { sealedBid: false } }).svc.authorize(ORG, 'r1', 'pw', setup().as('u1'), ctx)).rejects.toBeInstanceOf(BadRequestException);
    const today = new Date().toISOString().slice(0, 10);
    await expect(setup({ rfq: { bidClosingDate: today } }).svc.authorize(ORG, 'r1', 'pw', setup().as('u1'), ctx)).rejects.toThrow(/bid closing date has passed/);
    await expect(setup({ authorization: null }).svc.authorize(ORG, 'r1', 'pw', setup().as('u1'), ctx)).rejects.toThrow(/no active bid opening authorization/);
  });

  it('checks the sign-in password: not validated, wrong, locked — no authorization recorded', async () => {
    for (const [check, err] of [['not-validated', ConflictException], ['wrong', BadRequestException], ['locked', ForbiddenException]] as const) {
      const { svc, participants, events, as } = setup({ check });
      await expect(svc.authorize(ORG, 'r1', 'pw', as('u1'), ctx, ['v1'])).rejects.toBeInstanceOf(err);
      expect(participants).toHaveLength(0);
      expect(events()).toEqual([RfqAccessEvent.AUTHORIZATION_FAILED]);
    }
  });

  it('audit rows carry no password', async () => {
    const { svc, audit, as } = setup({ check: 'wrong' });
    await expect(svc.authorize(ORG, 'r1', 'Secret@Value1', as('u1'), ctx, ['v1'])).rejects.toThrow();
    expect(JSON.stringify(audit.record.mock.calls)).not.toContain('Secret@Value1');
  });

  it('needs enough eligible authorizers for the quorum', async () => {
    const { svc, as } = setup({ users: [eligible(1), eligible(2)] });
    await expect(svc.authorize(ORG, 'r1', 'pw', as('u1'), ctx, ['v1'])).rejects.toThrow(/2 eligible .* needs 3/);
  });

  it('counts external users from User Management (verified, active) and invited ones only once activated', async () => {
    const ext = (i: number, user: Record<string, unknown>) => ({
      ...eligible(i), userType: AuthorizedUserType.EXTERNAL, user: { id: `u${i}`, is_active: 1, is_deleted: false, ...user },
    });
    const { svc } = setup({ users: [
      eligible(1),
      ext(2, { is_email_verified: true }),
      ext(3, { is_email_verified: false }),
      ext(4, { is_email_verified: false }),
      ext(5, { is_email_verified: false }),
    ] });
    (svc as any).accountRepo.find = jest.fn(async () => [{ userId: 'u4', activatedAt: new Date() }, { userId: 'u5', activatedAt: null }]);
    const { users } = await svc.eligibleParticipants(ORG, 'p1');
    expect(users.map((u) => u.userId).sort()).toEqual(['u1', 'u2', 'u4']);
  });
});

// ── Prices after a partial opening ──────────────────────────────────

describe('RFQ prices after the bid opening', () => {
  const response = () => ({
    vendors: [{ id: 'v1', quotedTotal: 10, quotedTotalUsd: 10 }, { id: 'v2', quotedTotal: 20, quotedTotalUsd: 20 }],
    responses: [
      { id: 'v1', quotedCurrency: 'USD', quotedTotal: 10, quotedTotalUsd: 10, otherCharges: [{ amount: 1 }], optionalCharges: [{ amount: 2 }], optionalChargesTotal: 2, quotes: [{ unitPrice: 5, totalPrice: 10 }] },
      { id: 'v2', quotedCurrency: 'USD', quotedTotal: 20, quotedTotalUsd: 20, otherCharges: [], optionalCharges: [{ amount: 3 }], optionalChargesTotal: 3, quotes: [{ unitPrice: 4, totalPrice: 20 }] },
    ],
  }) as any;

  it('hides only the vendors left out of the opening (and every price of theirs, optional charges too)', () => {
    const r = RfqService.withoutVendorPrices(response(), new Set(['v2']));
    expect(r.vendors[0].quotedTotal).toBe(10);
    expect(r.responses[0].quotes[0].unitPrice).toBe(5);
    expect(r.vendors[1].quotedTotal).toBeNull();
    expect(r.responses[1]).toMatchObject({ quotedTotal: null, optionalCharges: [], optionalChargesTotal: null, otherCharges: [] });
    expect(r.responses[1].quotes[0].unitPrice).toBeNull();
    // No set: every vendor.
    expect(RfqService.withoutVendorPrices(response()).responses.every((x: any) => x.quotedTotal === null)).toBe(true);
  });

  it('sealed: every vendor until opened; after, the ones the opening left out; an old opening (no choice) released all', async () => {
    const svc = Object.create(RfqService.prototype) as any;
    const rfq = { id: 'r1', sealedBid: true, status: 'ISSUED', vendors: [{ id: 'v1' }, { id: 'v2' }, { id: 'v3' }] };
    svc.dataSource = { query: jest.fn(async () => []) };
    expect(await svc.sealedVendorIds(rfq)).toBe('ALL');
    svc.dataSource = { query: jest.fn(async () => [{ selectedVendorIds: '["v1","v3"]' }]) };
    expect([...(await svc.sealedVendorIds(rfq))]).toEqual(['v2']);
    svc.dataSource = { query: jest.fn(async () => [{ selectedVendorIds: null }]) };
    expect((await svc.sealedVendorIds(rfq)).size).toBe(0);
    expect((await svc.sealedVendorIds({ ...rfq, sealedBid: false })).size).toBe(0);
  });
});
