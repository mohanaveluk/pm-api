import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, MaxLength } from 'class-validator';
import {
  APPLICATION_THEMES, DATE_FORMATS, FONT_SIZES, LANDING_PAGES, LANGUAGES, NAVIGATION_THEMES, PAGE_SIZES, SIDEBAR_BEHAVIORS,
  TABLE_DENSITIES, TIME_FORMATS,
} from '../user-preferences.constants';

const SUPPORTED_TIME_ZONES = (() => {
  try {
    return new Set<string>([...(Intl as unknown as { supportedValuesOf(k: string): string[] }).supportedValuesOf('timeZone'), 'UTC']);
  } catch {
    return null;
  }
})();

/** Every preference, all required (PUT). */
export class UpdateUserPreferenceDto {
  @ApiProperty() @IsBoolean() autoSaveEnabled: boolean;
  @ApiProperty({ enum: NAVIGATION_THEMES, description: 'A named preset — never a colour code' }) @IsIn(NAVIGATION_THEMES as unknown as string[], { message: 'Choose one of the navigation colour themes' }) navigationTheme: string;
  @ApiProperty({ enum: APPLICATION_THEMES }) @IsIn(APPLICATION_THEMES as unknown as string[]) applicationTheme: string;
  @ApiProperty({ enum: LANGUAGES }) @IsIn(LANGUAGES as unknown as string[]) language: string;
  @ApiProperty({ enum: DATE_FORMATS }) @IsIn(DATE_FORMATS as unknown as string[]) dateFormat: string;
  @ApiProperty({ enum: TIME_FORMATS }) @IsIn(TIME_FORMATS as unknown as string[]) timeFormat: string;
  @ApiProperty({ example: 'Asia/Dubai' }) @IsString() @MaxLength(64) timeZone: string;
  @ApiProperty({ enum: LANDING_PAGES }) @IsIn(LANDING_PAGES as unknown as string[]) defaultLandingPage: string;
  @ApiProperty({ enum: PAGE_SIZES }) @Type(() => Number) @IsInt() @IsIn(PAGE_SIZES as unknown as number[]) defaultPageSize: number;
  @ApiProperty({ enum: TABLE_DENSITIES }) @IsIn(TABLE_DENSITIES as unknown as string[]) tableDensity: string;
  @ApiProperty({ enum: SIDEBAR_BEHAVIORS }) @IsIn(SIDEBAR_BEHAVIORS as unknown as string[]) sidebarBehavior: string;
  @ApiProperty() @IsBoolean() inAppNotifications: boolean;
  @ApiProperty({ description: 'Optional emails only — security and required procurement emails are always sent' }) @IsBoolean() emailNotifications: boolean;
  @ApiProperty() @IsBoolean() assignmentNotifications: boolean;
  @ApiProperty() @IsBoolean() approvalNotifications: boolean;
  @ApiProperty() @IsBoolean() rfqNotifications: boolean;
  @ApiProperty() @IsBoolean() bidOpeningNotifications: boolean;
  @ApiProperty() @IsBoolean() reminderNotifications: boolean;
  @ApiProperty({ enum: FONT_SIZES }) @IsIn(FONT_SIZES as unknown as string[]) fontSize: string;
  @ApiProperty() @IsBoolean() reducedMotion: boolean;
  @ApiProperty() @IsBoolean() highContrast: boolean;
}

/** Some preferences (PATCH). */
export class PatchUserPreferenceDto extends PartialType(UpdateUserPreferenceDto) {}

export class UserPreferenceResponseDto extends UpdateUserPreferenceDto {
  @ApiPropertyOptional({ description: 'Null until the user saves preferences (the defaults apply)' }) updatedAt: Date | null;
  @ApiProperty({ description: 'The values are the defaults (nothing saved yet)' }) isDefault: boolean;
}

export function isSupportedTimeZone(tz: string): boolean {
  return SUPPORTED_TIME_ZONES ? SUPPORTED_TIME_ZONES.has(tz) : /^[A-Za-z_]+(\/[A-Za-z0-9_+\-]+)*$/.test(tz);
}
