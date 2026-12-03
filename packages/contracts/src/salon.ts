import { z } from 'zod';

import { OptionalPhoneSchema } from './phone.js';

/** Locales shipped in R1 (spec §10). */
export const LOCALES = ['pl', 'en'] as const;
export const LocaleSchema = z.enum(LOCALES);
export type Locale = z.infer<typeof LocaleSchema>;

/** Text stored per locale (JSONB). Missing translations are empty strings. */
const localizedText = (max: number) =>
  z
    .object({
      pl: z.string().trim().max(max).default(''),
      en: z.string().trim().max(max).default(''),
    })
    .prefault({});
export type SlotRules = z.infer<typeof SlotRulesSchema>;
export type LocalizedText = Record<Locale, string>;

const optionalText = (max: number) => z.string().trim().max(max).default('');
const optionalEmail = z.union([z.literal(''), z.email().max(254)]).default('');
const optionalUrl = z.union([z.literal(''), z.url({ protocol: /^https?$/ }).max(500)]).default('');

export const SalonAddressSchema = z
  .object({
    street: optionalText(200),
    postalCode: optionalText(20),
    city: optionalText(100),
    /** ISO 3166-1 alpha-2. */
    country: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{2}$/)
      .default('PL'),
  })
  .prefault({});
export type SalonAddress = z.infer<typeof SalonAddressSchema>;

export const SalonLinksSchema = z
  .object({
    website: optionalUrl,
    instagram: optionalUrl,
    facebook: optionalUrl,
    tiktok: optionalUrl,
    /** Link to the salon on a map. When empty, a map search by address is used. */
    map: optionalUrl,
  })
  .prefault({});

/** Booking slot rules (spec §5.3). Read by the slot engine (ticket 06). */
export const SlotRulesSchema = z
  .object({
    slotStepMin: z.literal([5, 10, 15, 20, 30, 60]).default(15),
    minLeadTimeMin: z
      .number()
      .int()
      .min(0)
      .max(7 * 24 * 60)
      .default(120),
    horizonDays: z.number().int().min(1).max(365).default(60),
    allowBufferPastClosing: z.boolean().default(false),
  })
  .prefault({});

/** Anti-spam limits (spec §8). Read by guest booking (ticket 08). */
export const AntiSpamSchema = z
  .object({
    maxActiveFutureBookingsPerPhone: z.number().int().min(1).max(50).default(2),
  })
  .prefault({});

/**
 * Where booking notifications for the master go (spec §5.5). By default the admin's login
 * email receives them; `separateEmail` sends them to a dedicated mailbox instead.
 * Never exposed publicly.
 */
export const NotificationSettingsSchema = z
  .object({
    separateEmail: z.boolean().default(false),
    email: optionalEmail,
  })
  .refine((n) => !n.separateEmail || n.email !== '', {
    message: 'Required when a separate notification email is used',
    path: ['email'],
  })
  .prefault({});
export type NotificationSettings = z.infer<typeof NotificationSettingsSchema>;

/**
 * Everything the salon can configure, stored as one JSONB document (spec §9.3).
 * Every field has a default, so documents written by older versions stay valid.
 * `timezone` and `currency` are fixed per installation: not editable in the admin,
 * changed only by the developer directly in the database.
 */
export const SalonSettingsSchema = z.object({
  name: optionalText(120),
  description: localizedText(2000),
  address: SalonAddressSchema,
  phone: OptionalPhoneSchema.default(''),
  email: optionalEmail,
  links: SalonLinksSchema,
  privacyPolicy: localizedText(50_000),
  landingLanguage: LocaleSchema.default('pl'),
  adminLanguage: LocaleSchema.default('pl'),
  timezone: z.string().default('Europe/Warsaw'),
  currency: z.string().length(3).default('PLN'),
  slotRules: SlotRulesSchema,
  antiSpam: AntiSpamSchema,
  notifications: NotificationSettingsSchema,
});
export type SalonSettings = z.infer<typeof SalonSettingsSchema>;

/** Settings fixed per installation; the admin API never changes them. */
export const FIXED_SALON_SETTINGS = ['timezone', 'currency'] as const;

/** `PUT /api/admin/salon-settings` body: everything except the fixed fields; a name is required. */
export const SalonSettingsUpdateSchema = SalonSettingsSchema.omit({
  timezone: true,
  currency: true,
}).extend({
  name: z.string().trim().min(1).max(120),
});
export type SalonSettingsUpdateInput = z.input<typeof SalonSettingsUpdateSchema>;
export type SalonSettingsUpdate = z.output<typeof SalonSettingsUpdateSchema>;

/** `GET /api/salon/public`: what the landing page may show. No limits or internal rules. */
export const PublicSalonSchema = SalonSettingsSchema.pick({
  name: true,
  description: true,
  address: true,
  phone: true,
  email: true,
  links: true,
  privacyPolicy: true,
  landingLanguage: true,
  adminLanguage: true,
  timezone: true,
  currency: true,
});
export type PublicSalon = z.infer<typeof PublicSalonSchema>;
