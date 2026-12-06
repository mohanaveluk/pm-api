import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UserPreferencesService } from './user-preferences.service';
import { PatchUserPreferenceDto } from './dto/user-preference.dto';
import { DEFAULT_PREFERENCES } from './user-preferences.constants';
import { NotificationService } from '../notification/notification.service';

function setup(rows: Record<string, unknown>[] = []) {
  const store = new Map(rows.map((r) => [r.userId as string, { ...r }]));
  const repo = {
    findOne: jest.fn(async ({ where }: any) => store.get(where.userId) ?? null),
    find: jest.fn(async ({ where }: any) => [...store.values()].filter((r) => (where.userId._value ?? []).includes(r.userId))),
    create: jest.fn((v: any) => ({ ...v })),
    save: jest.fn(async (v: any) => { const row = { ...v, updatedAt: new Date() }; store.set(v.userId, row); return row; }),
    delete: jest.fn(async ({ userId }: any) => { store.delete(userId); }),
  };
  return { svc: new UserPreferencesService(repo as any), store };
}

describe('UserPreferencesService', () => {
  it('returns the defaults when the user has saved nothing', async () => {
    const res = await setup().svc.get('u1');
    expect(res).toMatchObject({ ...DEFAULT_PREFERENCES, isDefault: true, updatedAt: null });
  });

  it('saves only for the signed-in user and keeps the rest of the defaults', async () => {
    const { svc, store } = setup();
    const res = await svc.patch('u1', { navigationTheme: 'emerald', applicationTheme: 'dark' });
    expect(res).toMatchObject({ navigationTheme: 'emerald', applicationTheme: 'dark', defaultPageSize: 25, isDefault: false });
    expect([...store.keys()]).toEqual(['u1']);
    expect((await svc.get('u2')).navigationTheme).toBe('default');
  });

  it('reset brings back the defaults', async () => {
    const { svc } = setup([{ userId: 'u1', ...DEFAULT_PREFERENCES, navigationTheme: 'burgundy' }]);
    expect((await svc.reset('u1')).navigationTheme).toBe('default');
  });

  it('accepts only approved theme identifiers — never a colour code', async () => {
    const errors = await validate(plainToInstance(PatchUserPreferenceDto, { navigationTheme: '#ff0000', applicationTheme: 'neon', defaultPageSize: 7 }));
    expect(errors.map((e) => e.property).sort()).toEqual(['applicationTheme', 'defaultPageSize', 'navigationTheme']);
    expect(await validate(plainToInstance(PatchUserPreferenceDto, { navigationTheme: 'royal-blue', defaultPageSize: 50 }))).toHaveLength(0);
  });

  it('refuses an unknown time zone', async () => {
    await expect(setup().svc.patch('u1', { timeZone: 'Mars/Olympus' })).rejects.toThrow(/time zone/);
  });

  it('in-app notifications follow each user\'s switches (no preferences = everything)', async () => {
    const { svc } = setup([
      { userId: 'off', ...DEFAULT_PREFERENCES, inAppNotifications: false },
      { userId: 'noRfq', ...DEFAULT_PREFERENCES, rfqNotifications: false },
    ]);
    const wanted = await svc.wantsInApp(['off', 'noRfq', 'fresh'], 'rfq');
    expect([...wanted]).toEqual(['fresh']);
    expect([...(await svc.wantsInApp(['noRfq'], 'approval'))]).toEqual(['noRfq']);
  });

  it('maps workflow steps to the right notification switch', () => {
    expect(NotificationService.categoryOf('RFQ', 'ISSUED')).toBe('rfq');
    expect(NotificationService.categoryOf('BID_OPENING', 'OPENED')).toBe('bidOpening');
    expect(NotificationService.categoryOf('PROJECT_ASSIGNMENT', 'ASSIGNED')).toBe('assignment');
    expect(NotificationService.categoryOf('MATERIAL_REQUISITION', 'APPROVED')).toBe('approval');
    expect(NotificationService.categoryOf('VENDOR', 'UPDATED')).toBe('general');
  });
});
