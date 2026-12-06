import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { UserPreference } from './entities/user-preference.entity';
import { DEFAULT_PREFERENCES, PreferenceValues } from './user-preferences.constants';
import { PatchUserPreferenceDto, UpdateUserPreferenceDto, UserPreferenceResponseDto, isSupportedTimeZone } from './dto/user-preference.dto';

const KEYS = Object.keys(DEFAULT_PREFERENCES) as Array<keyof PreferenceValues>;

/** In-app notification categories a user can switch off (security and account notices cannot be). */
export type NotificationCategory = 'assignment' | 'approval' | 'rfq' | 'bidOpening' | 'reminder' | 'general';

/**
 * Per-user preferences. Every call acts on the signed-in user's own row only
 * (the user id comes from the token, never from the request). A user without a
 * row gets the defaults; the row is created on the first save.
 */
@Injectable()
export class UserPreferencesService {
  constructor(@InjectRepository(UserPreference) private readonly repo: Repository<UserPreference>) {}

  async get(userId: string): Promise<UserPreferenceResponseDto> {
    const row = await this.repo.findOne({ where: { userId } });
    return this.toResponse(row);
  }

  async replace(userId: string, dto: UpdateUserPreferenceDto): Promise<UserPreferenceResponseDto> {
    return this.save(userId, dto as unknown as Partial<PreferenceValues>);
  }

  async patch(userId: string, dto: PatchUserPreferenceDto): Promise<UserPreferenceResponseDto> {
    return this.save(userId, dto as unknown as Partial<PreferenceValues>);
  }

  async reset(userId: string): Promise<UserPreferenceResponseDto> {
    await this.repo.delete({ userId });
    return this.toResponse(null);
  }

  /**
   * Of the given users, those who want an in-app notification of this
   * category. Users without preferences get everything.
   */
  async wantsInApp(userIds: string[], category: NotificationCategory): Promise<Set<string>> {
    if (!userIds.length) return new Set();
    const rows = await this.repo.find({ where: { userId: In(userIds) } });
    const byUser = new Map(rows.map((r) => [r.userId, r]));
    return new Set(userIds.filter((id) => {
      const p = byUser.get(id);
      if (!p) return true;
      if (!p.inAppNotifications) return false;
      switch (category) {
        case 'assignment': return p.assignmentNotifications;
        case 'approval': return p.approvalNotifications;
        case 'rfq': return p.rfqNotifications;
        case 'bidOpening': return p.bidOpeningNotifications;
        case 'reminder': return p.reminderNotifications;
        default: return true;
      }
    }));
  }

  private async save(userId: string, values: Partial<PreferenceValues>): Promise<UserPreferenceResponseDto> {
    if (values.timeZone !== undefined && !isSupportedTimeZone(values.timeZone)) throw new BadRequestException('Choose a supported time zone');
    const picked = Object.fromEntries(KEYS.filter((k) => values[k] !== undefined).map((k) => [k, values[k]])) as Partial<PreferenceValues>;
    let row = await this.repo.findOne({ where: { userId } });
    row = row ? Object.assign(row, picked) : this.repo.create({ ...DEFAULT_PREFERENCES, ...picked, userId });
    try {
      return this.toResponse(await this.repo.save(row));
    } catch (err) {
      // Two first saves at once: the unique userId index lets one win; apply this one on top.
      if ((err as { code?: string })?.code === 'ER_DUP_ENTRY') {
        const existing = await this.repo.findOneOrFail({ where: { userId } });
        return this.toResponse(await this.repo.save(Object.assign(existing, picked)));
      }
      throw err;
    }
  }

  private toResponse(row: UserPreference | null): UserPreferenceResponseDto {
    const values = Object.fromEntries(KEYS.map((k) => [k, row ? (row as unknown as PreferenceValues)[k] : DEFAULT_PREFERENCES[k]])) as unknown as PreferenceValues;
    return { ...values, updatedAt: row?.updatedAt ?? null, isDefault: !row } as UserPreferenceResponseDto;
  }
}
