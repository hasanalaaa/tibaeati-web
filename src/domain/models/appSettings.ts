import { z } from '@/lib/validation';

export const APP_SETTINGS_SCHEMA_VERSION = 1;

const margin = z.number().min(0).max(50);

/** Non-UI preferences Swift kept in @AppStorage. Language and appearance stay in localStorage. */
export const AppSettingsSchema = z.object({
  schemaVersion: z.literal(APP_SETTINGS_SCHEMA_VERSION),
  pageMarginTop: margin.default(8),
  pageMarginBottom: margin.default(8),
  pageMarginLeading: margin.default(8),
  pageMarginTrailing: margin.default(8),
  onboardingCompleted: z.boolean().default(false),
  privacyLockEnabled: z.boolean().default(false),
  privacyHideInSwitcher: z.boolean().default(true),
  /** LOCK-2: lock again after this many idle minutes; 0 = only when leaving the app. */
  privacyIdleLockMinutes: z.number().int().min(0).max(60).default(5),
  /** App lock secret (D14): a WebAuthn credential id, or a PBKDF2 PIN hash + salt (base64). */
  lockCredentialId: z.string().optional(),
  lockPinHash: z.string().optional(),
  lockPinSalt: z.string().optional(),
});
export type AppSettings = z.output<typeof AppSettingsSchema>;

export const defaultAppSettings = (): AppSettings =>
  AppSettingsSchema.parse({ schemaVersion: APP_SETTINGS_SCHEMA_VERSION });
