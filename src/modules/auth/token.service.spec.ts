import { JwtService } from '@nestjs/jwt';
import { TokenService } from './token.service';

describe('TokenService', () => {
  const jwt = new JwtService({ secret: 'test-secret', signOptions: { expiresIn: '1h' } });
  const user: any = {
    id: 'user-id-1', uguid: 'user-guid-1', email: 'a@example.test', first_name: 'Ann', last_name: 'Lee',
    organizationId: 'org-1', role: { id: 'r1', name: 'OrganizationAdmin' }, role_guid: 'r1',
    is_active: 1, is_deleted: false, is_internal: 1,
  };
  const future = () => new Date(Date.now() + 60_000);

  function build(row: any) {
    const repo: any = {
      findOne: jest.fn().mockResolvedValue(row),
      create: jest.fn((x) => x),
      save: jest.fn(async (x) => ({ ...x, token: 'refresh-1' })),
    };
    return { service: new TokenService(jwt, repo), repo };
  }

  it('a refreshed access token carries the same claims as the sign-in token (sub = user.id)', async () => {
    const { service, repo } = build({ token: 'refresh-1', expiresAt: future(), user });
    const signIn = jwt.decode((await service.generateTokens(user)).access_token);
    const refreshed = jwt.decode((await service.refreshAccessToken('refresh-1')).access_token);

    expect(refreshed.sub).toBe('user-id-1'); // JwtStrategy looks the user up by id
    for (const k of ['sub', 'email', 'first_name', 'last_name', 'username', 'organizationId', 'role']) {
      expect(refreshed[k]).toEqual(signIn[k]);
    }
    expect(repo.findOne).toHaveBeenCalledWith(expect.objectContaining({ relations: ['user', 'user.role'] }));
  });

  it('refuses an unknown, expired, deleted or deactivated refresh', async () => {
    await expect(build(null).service.refreshAccessToken('x')).rejects.toThrow('Invalid refresh token');
    await expect(build({ expiresAt: new Date(Date.now() - 1000), user }).service.refreshAccessToken('x')).rejects.toThrow('expired');
    await expect(build({ expiresAt: future(), user: { ...user, is_deleted: true } }).service.refreshAccessToken('x')).rejects.toThrow('Invalid');
    await expect(build({ expiresAt: future(), user: { ...user, is_active: 0 } }).service.refreshAccessToken('x')).rejects.toThrow('Invalid');
  });
});
