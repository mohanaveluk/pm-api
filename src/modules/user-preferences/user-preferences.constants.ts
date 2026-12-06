/**
 * The approved choices of every preference. The API accepts only these values —
 * navigation colours are named presets (the colours themselves live in the web
 * app's theme definitions), never user-supplied colour codes.
 */
export const NAVIGATION_THEMES = [
  'default', 'classic-navy', 'royal-blue', 'ocean-blue', 'slate', 'emerald', 'burgundy', 'charcoal', 'indigo',
] as const;
export const APPLICATION_THEMES = ['light', 'dark', 'system'] as const;
export const LANGUAGES = ['en'] as const;
export const DATE_FORMATS = ['MM/DD/YYYY', 'DD/MM/YYYY', 'YYYY-MM-DD'] as const;
export const TIME_FORMATS = ['12h', '24h'] as const;
export const LANDING_PAGES = ['dashboard', 'projects', 'my-projects'] as const;
export const PAGE_SIZES = [10, 25, 50, 100] as const;
export const TABLE_DENSITIES = ['compact', 'comfortable', 'spacious'] as const;
export const SIDEBAR_BEHAVIORS = ['expanded', 'collapsed', 'remember'] as const;
export const FONT_SIZES = ['small', 'medium', 'large'] as const;

export type NavigationTheme = (typeof NAVIGATION_THEMES)[number];

/** The preferences of a user who has saved none (and what Reset restores). */
export const DEFAULT_PREFERENCES = {
  autoSaveEnabled: false,
  navigationTheme: 'default' as NavigationTheme,
  applicationTheme: 'system' as (typeof APPLICATION_THEMES)[number],
  language: 'en',
  dateFormat: 'DD/MM/YYYY' as (typeof DATE_FORMATS)[number],
  timeFormat: '12h' as (typeof TIME_FORMATS)[number],
  timeZone: 'UTC',
  defaultLandingPage: 'dashboard' as (typeof LANDING_PAGES)[number],
  defaultPageSize: 25,
  tableDensity: 'comfortable' as (typeof TABLE_DENSITIES)[number],
  sidebarBehavior: 'remember' as (typeof SIDEBAR_BEHAVIORS)[number],
  inAppNotifications: true,
  emailNotifications: true,
  assignmentNotifications: true,
  approvalNotifications: true,
  rfqNotifications: true,
  bidOpeningNotifications: true,
  reminderNotifications: true,
  fontSize: 'medium' as (typeof FONT_SIZES)[number],
  reducedMotion: false,
  highContrast: false,
};

export type PreferenceValues = typeof DEFAULT_PREFERENCES;
