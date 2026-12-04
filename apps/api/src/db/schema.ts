// Drizzle table definitions.
// Extensions and constraints drizzle-kit cannot express (btree_gist, EXCLUDE) live in
// hand-written SQL migrations under ./drizzle.
import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  index,
  inet,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  smallint,
  text,
  time,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
};

/** Why the user owes a new set of recovery codes (ADR-0005). */
export const recoveryCodesRenewalReason = pgEnum('recovery_codes_renewal_reason', [
  /** The admin asked for new codes in the settings. */
  'REISSUE',
  /** A new authenticator was activated: the previous codes are gone. */
  'NEW_AUTHENTICATOR',
]);

/**
 * Identity only (spec §2). Roles and permissions arrive in R2 as separate tables;
 * R1 knows exactly one kind of user: the single SUPER_ADMIN.
 */
export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Stored normalized (trimmed, lower-case); the check constraint enforces it. */
    email: text('email').notNull(),
    /** Argon2id PHC string. */
    passwordHash: text('password_hash').notNull(),
    isSuperAdmin: boolean('is_super_admin').notNull().default(false),
    /** Forced password change on first login (ticket 17). */
    mustChangePassword: boolean('must_change_password').notNull().default(true),
    /** Active TOTP secret, AES-256-GCM `vN:…` with AAD `totp:active:<id>` (ADR-0004). */
    totpSecretEnc: text('totp_secret_enc'),
    totpEnabledAt: timestamp('totp_enabled_at', { withTimezone: true }),
    /** Time step of the last accepted TOTP code: a code at or before it is a replay. */
    totpLastStep: bigint('totp_last_step', { mode: 'number' }),
    /** Recovery codes are confirmed when this equals the batch of the user's current codes. */
    recoveryCodesConfirmedBatchId: uuid('recovery_codes_confirmed_batch_id'),
    /** Set only by the local / demo / e2e bootstrap: no recovery codes are issued (ADR-0004). */
    recoveryCodesWaivedAt: timestamp('recovery_codes_waived_at', { withTimezone: true }),
    /**
     * A new set of recovery codes is owed since this time (ADR-0005): logins stop at
     * `RECOVERY_CODES`, and only a set created after it can be confirmed. Kept apart from any
     * session, so a lost session does not lift it; cleared when such a set is confirmed.
     */
    recoveryCodesRenewalRequiredAt: timestamp('recovery_codes_renewal_required_at', {
      withTimezone: true,
    }),
    recoveryCodesRenewalReason: recoveryCodesRenewalReason('recovery_codes_renewal_reason'),
    ...timestamps,
  },
  (t) => [
    check(
      'users_recovery_codes_renewal_complete',
      sql`(${t.recoveryCodesRenewalRequiredAt} IS NULL) = (${t.recoveryCodesRenewalReason} IS NULL)`,
    ),
    check(
      'users_totp_enabled_with_secret',
      sql`(${t.totpSecretEnc} IS NULL) = (${t.totpEnabledAt} IS NULL)`,
    ),
    uniqueIndex('users_email_key').on(t.email),
    check('users_email_normalized', sql`${t.email} = lower(btrim(${t.email}))`),
    // At most one SUPER_ADMIN can ever exist.
    uniqueIndex('users_single_super_admin_key')
      .on(t.isSuperAdmin)
      .where(sql`${t.isSuperAdmin}`),
  ],
);

/**
 * Server-side sessions (spec §2.3). The cookie carries a random token; only its
 * SHA-256 hash (hex) is stored, so a database leak does not leak live sessions.
 */
/**
 * Recovery codes (ADR-0004, ADR-0005): each code hashed with Argon2id. A new set (`batch_id`)
 * replaces the previous one; a code used to log in keeps its row with `used_at`.
 */
export const recoveryCodes = pgTable(
  'recovery_codes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    batchId: uuid('batch_id').notNull(),
    codeHash: text('code_hash').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    usedAt: timestamp('used_at', { withTimezone: true }),
  },
  (t) => [index('recovery_codes_user_id_batch_id_idx').on(t.userId, t.batchId)],
);

/** How a session got past the second factor (ADR-0005). */
export const sessionLoginMethod = pgEnum('session_login_method', [
  /** A TOTP code (also the first code of a new authenticator), or a pre-configured admin. */
  'PASSWORD_TOTP',
  /** A recovery code instead of TOTP; the session remembers the set it came from. */
  'RECOVERY_CODE',
]);

/** Login stage of a session (spec §2.3, ADR-0004); only `FULL` reaches the panel. */
export const sessionStage = pgEnum('session_stage', [
  'PASSWORD_CHANGE',
  'TOTP_SETUP',
  'RECOVERY_CODES',
  'TOTP_VERIFY',
  'FULL',
]);

export const sessions = pgTable(
  'sessions',
  {
    idHash: text('id_hash').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    userAgent: text('user_agent'),
    ip: inet('ip'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /** Idle timeout is measured from here; updated at most once per minute. */
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }).notNull().defaultNow(),
    /** Absolute expiry: created_at + 30 days (`FULL`) or + 15 minutes (any other stage). */
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    /** No default: every session states its stage, nothing becomes `FULL` implicitly. */
    stage: sessionStage('stage').notNull(),
    /** Wrong TOTP codes in this unfinished session; the 5th deletes it. */
    failedAttempts: smallint('failed_attempts').notNull().default(0),
    /**
     * Draft TOTP secret, AAD `totp:pending:<user_id>`: of the `TOTP_SETUP` stage, or of an
     * authenticator replacement in a `FULL` session (valid 15 minutes from `started_at`).
     */
    totpPendingSecretEnc: text('totp_pending_secret_enc'),
    totpPendingStartedAt: timestamp('totp_pending_started_at', { withTimezone: true }),
    /** Sessions opened before ticket 18 PR 2 count as TOTP logins (the default). */
    loginMethod: sessionLoginMethod('login_method').notNull().default('PASSWORD_TOTP'),
    /** The set of the recovery code that opened the session; set exactly for `RECOVERY_CODE`. */
    loginRecoveryBatchId: uuid('login_recovery_batch_id'),
    /**
     * Wrong re-checks in a row in an open session (current password and TOTP together); the 5th
     * deletes the session. Reset only when every factor of an action was right.
     */
    failedRechecks: smallint('failed_rechecks').notNull().default(0),
    /**
     * The recovery set this `RECOVERY_CODES` session was shown (it issued it). Only that set can
     * be confirmed as "just shown"; the client never chooses the mode by itself.
     */
    issuedRecoveryBatchId: uuid('issued_recovery_batch_id'),
    /**
     * The session was `FULL` before it came to `RECOVERY_CODES` (authenticator replaced, codes
     * re-issued): confirming the set is no new login.
     */
    recoveryStepReentry: boolean('recovery_step_reentry').notNull().default(false),
  },
  (t) => [
    check(
      'sessions_totp_pending_complete',
      sql`(${t.totpPendingSecretEnc} IS NULL) = (${t.totpPendingStartedAt} IS NULL)`,
    ),
    check(
      'sessions_login_recovery_batch',
      sql`(${t.loginMethod} = 'RECOVERY_CODE') = (${t.loginRecoveryBatchId} IS NOT NULL)`,
    ),
    check(
      'sessions_recovery_step_only',
      sql`(${t.issuedRecoveryBatchId} IS NULL AND NOT ${t.recoveryStepReentry}) OR ${t.stage} = 'RECOVERY_CODES'`,
    ),
    index('sessions_user_id_idx').on(t.userId),
    index('sessions_expires_at_idx').on(t.expiresAt),
    check('sessions_id_hash_format', sql`${t.idHash} ~ '^[0-9a-f]{64}$'`),
    check('sessions_expiry_after_creation', sql`${t.expiresAt} > ${t.createdAt}`),
  ],
);

/**
 * Security events (spec §2.5, ADR-0005): who did what, from where. Never holds emails, names,
 * phones, block reasons, codes or tokens. Rows are deleted 90 days after `occurred_at`.
 */
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Dotted name, e.g. `auth.login.succeeded`; the list lives in `audit/audit-events.ts`. */
    eventType: text('event_type').notNull(),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
    /** The account the event belongs to; null when unknown (login with an unknown email). */
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    /** The affected object when it is not the account itself; both set or both null. */
    targetType: text('target_type'),
    targetId: uuid('target_id'),
    ip: inet('ip'),
    userAgent: text('user_agent'),
    /** Technical fields of this event type only. */
    details: jsonb('details').$type<Record<string, unknown>>().notNull().default({}),
  },
  (t) => [
    index('audit_logs_occurred_at_idx').on(t.occurredAt),
    index('audit_logs_user_id_occurred_at_idx').on(t.userId, t.occurredAt),
    check('audit_logs_event_type_format', sql`${t.eventType} ~ '^[a-z_]+([.][a-z_]+)+$'`),
    check('audit_logs_target_complete', sql`(${t.targetType} IS NULL) = (${t.targetId} IS NULL)`),
    check('audit_logs_user_agent_length', sql`char_length(${t.userAgent}) <= 512`),
    check('audit_logs_details_is_object', sql`jsonb_typeof(${t.details}) = 'object'`),
  ],
);

/**
 * Business profile of a master (spec §2, §3). R1 has exactly one row, owned by the
 * SUPER_ADMIN; schedules and bookings will reference it. A user without a master
 * profile is hidden from the landing page and the booking calendar.
 */
export const masterProfiles = pgTable('master_profiles', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id')
    .notNull()
    .unique('master_profiles_user_id_key')
    .references(() => users.id, { onDelete: 'restrict' }),
  displayName: text('display_name'),
  ...timestamps,
});

/**
 * Salon profile and settings (spec §9.3): a single row holding one JSONB document,
 * validated by `SalonSettingsSchema` from `@selfbook/contracts` on every read and write.
 * No row yet means "all defaults".
 */
export const salonSettings = pgTable(
  'salon_settings',
  {
    id: smallint('id').primaryKey().default(1),
    data: jsonb('data').notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    updatedByUserId: uuid('updated_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
  },
  (t) => [
    check('salon_settings_singleton', sql`${t.id} = 1`),
    check('salon_settings_data_is_object', sql`jsonb_typeof(${t.data}) = 'object'`),
  ],
);

/** Price display mode of a service (spec §4). */
export const servicePriceType = pgEnum('service_price_type', ['FIXED', 'FROM', 'ON_REQUEST']);

/** Optional grouping of services; deleting one moves its services to "no category". */
export const serviceCategories = pgTable(
  'service_categories',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** `{ pl, en }`; Polish is required. */
    name: jsonb('name').$type<{ pl: string; en: string }>().notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
    ...timestamps,
  },
  (t) => [check('service_categories_name_pl', sql`coalesce(${t.name}->>'pl', '') <> ''`)],
);

/**
 * Services (spec §4). Never deleted: archived instead, so bookings keep pointing at them.
 * `is_active = false` hides a service from the landing and booking without archiving it.
 */
export const services = pgTable(
  'services',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    categoryId: uuid('category_id').references(() => serviceCategories.id, {
      onDelete: 'set null',
    }),
    /** `{ pl, en }`; Polish is required. */
    name: jsonb('name').$type<{ pl: string; en: string }>().notNull(),
    description: jsonb('description').$type<{ pl: string; en: string }>().notNull(),
    durationMin: integer('duration_min').notNull(),
    bufferAfterMin: integer('buffer_after_min').notNull().default(0),
    priceType: servicePriceType('price_type').notNull(),
    /** Integer minor units of the salon currency; null exactly for ON_REQUEST. */
    priceMinor: integer('price_minor'),
    isActive: boolean('is_active').notNull().default(true),
    sortOrder: integer('sort_order').notNull().default(0),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    ...timestamps,
  },
  (t) => [
    index('services_category_id_idx').on(t.categoryId),
    check('services_name_pl', sql`coalesce(${t.name}->>'pl', '') <> ''`),
    check('services_duration_range', sql`${t.durationMin} BETWEEN 5 AND 600`),
    check('services_buffer_range', sql`${t.bufferAfterMin} BETWEEN 0 AND 240`),
    check(
      'services_price_matches_type',
      sql`(${t.priceType} = 'ON_REQUEST' AND ${t.priceMinor} IS NULL) OR (${t.priceType} <> 'ON_REQUEST' AND ${t.priceMinor} IS NOT NULL AND ${t.priceMinor} >= 0)`,
    ),
  ],
);

/**
 * Working hours (spec §3): local "from–to" intervals per ISO weekday (1 = Monday).
 * A weekday without rows is a day off. The table allows several intervals per day so breaks
 * can be added later without a migration; in R1 the API writes at most one per weekday.
 */
export const scheduleIntervals = pgTable(
  'schedule_intervals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    masterProfileId: uuid('master_profile_id')
      .notNull()
      .references(() => masterProfiles.id, { onDelete: 'cascade' }),
    weekday: smallint('weekday').notNull(),
    startTime: time('start_time').notNull(),
    endTime: time('end_time').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('schedule_intervals_master_profile_id_idx').on(t.masterProfileId),
    check('schedule_intervals_weekday_range', sql`${t.weekday} BETWEEN 1 AND 7`),
    check('schedule_intervals_end_after_start', sql`${t.endTime} > ${t.startTime}`),
  ],
);

/** Dates when the master does not work at all (holidays, vacation), spec §3. */
export const daysOff = pgTable(
  'days_off',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    masterProfileId: uuid('master_profile_id')
      .notNull()
      .references(() => masterProfiles.id, { onDelete: 'cascade' }),
    date: date('date', { mode: 'string' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('days_off_master_profile_id_date_key').on(t.masterProfileId, t.date)],
);

/**
 * Ad-hoc time blocks (spec §3): the master is unavailable in [starts_at, ends_at).
 * `version` is bumped on every update for optimistic locking (spec §5.4).
 */
export const timeBlocks = pgTable(
  'time_blocks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    masterProfileId: uuid('master_profile_id')
      .notNull()
      .references(() => masterProfiles.id, { onDelete: 'cascade' }),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
    comment: text('comment').notNull().default(''),
    version: integer('version').notNull().default(1),
    createdByUserId: uuid('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    ...timestamps,
  },
  (t) => [
    index('time_blocks_master_profile_id_starts_at_idx').on(t.masterProfileId, t.startsAt),
    check('time_blocks_ends_after_starts', sql`${t.endsAt} > ${t.startsAt}`),
  ],
);

/**
 * Clients (spec §6). Guest bookings upsert by phone; name and email follow the latest booking.
 * Phone is E.164, nullable (admin manual bookings, ticket 14) and unique when present.
 */
export const clients = pgTable(
  'clients',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    phone: text('phone'),
    name: text('name').notNull(),
    email: text('email'),
    /** Blocked guests cannot book online (ticket 08); only the admin blocks, with a reason. */
    isBlocked: boolean('is_blocked').notNull().default(false),
    blockedAt: timestamp('blocked_at', { withTimezone: true }),
    blockedReason: text('blocked_reason'),
    blockedByUserId: uuid('blocked_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('clients_phone_key').on(t.phone),
    check(
      'clients_block_complete',
      sql`(${t.isBlocked} AND ${t.blockedAt} IS NOT NULL AND coalesce(btrim(${t.blockedReason}), '') <> '') OR (NOT ${t.isBlocked} AND ${t.blockedAt} IS NULL AND ${t.blockedReason} IS NULL)`,
    ),
    check('clients_phone_e164', sql`${t.phone} ~ '^\\+[1-9][0-9]{6,14}$'`),
    check('clients_name_not_blank', sql`btrim(${t.name}) <> ''`),
  ],
);

/** Booking lifecycle (spec §5.2). Every status except CANCELLED blocks the slot. */
export const bookingStatus = pgEnum('booking_status', [
  'PENDING',
  'CONFIRMED',
  'COMPLETED',
  'NO_SHOW',
  'CANCELLED',
]);

/**
 * Bookings (spec §5.1). The master is busy in [starts_at, blocked_until), where
 * blocked_until = ends_at + buffer. Overlaps are rejected by the hand-written
 * `bookings_no_overlap` EXCLUDE constraint (migration 0005), not by application code.
 */
export const bookings = pgTable(
  'bookings',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** 128-bit random, base64url: the guest confirmation page `/booking/<public_id>`. */
    publicId: text('public_id').notNull(),
    masterProfileId: uuid('master_profile_id')
      .notNull()
      .references(() => masterProfiles.id, { onDelete: 'restrict' }),
    clientId: uuid('client_id')
      .notNull()
      .references(() => clients.id, { onDelete: 'restrict' }),
    /** Null for guest bookings. */
    createdByUserId: uuid('created_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    /** Client name as entered for this booking. */
    clientName: text('client_name').notNull(),
    /**
     * Email for this booking's notifications (ticket 15b): what the guest typed (null if empty),
     * or the client's email for admin bookings. Never read from the client card at send time, so
     * a guest entering someone else's phone cannot redirect emails about other bookings.
     */
    clientEmail: text('client_email'),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    endsAt: timestamp('ends_at', { withTimezone: true }).notNull(),
    blockedUntil: timestamp('blocked_until', { withTimezone: true }).notNull(),
    status: bookingStatus('status').notNull(),
    version: integer('version').notNull().default(1),
    /** Set when the admin has seen the new booking (badge, ticket 09). */
    acknowledgedAt: timestamp('acknowledged_at', { withTimezone: true }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelledByUserId: uuid('cancelled_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    cancelReason: text('cancel_reason'),
    /** Guest consent (spec §12); null for bookings made by the admin. */
    privacyAcceptedAt: timestamp('privacy_accepted_at', { withTimezone: true }),
    /** Short hash of the privacy policy text the guest saw. */
    privacyPolicyVersion: text('privacy_policy_version'),
    comment: text('comment').notNull().default(''),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('bookings_public_id_key').on(t.publicId),
    index('bookings_master_profile_id_starts_at_idx').on(t.masterProfileId, t.startsAt),
    index('bookings_client_id_idx').on(t.clientId),
    check('bookings_ends_after_starts', sql`${t.endsAt} > ${t.startsAt}`),
    check('bookings_blocked_until_after_ends', sql`${t.blockedUntil} >= ${t.endsAt}`),
    check(
      'bookings_cancelled_at_matches_status',
      sql`(${t.status} = 'CANCELLED') = (${t.cancelledAt} IS NOT NULL)`,
    ),
    check(
      'bookings_privacy_consent_complete',
      sql`(${t.privacyAcceptedAt} IS NULL) = (${t.privacyPolicyVersion} IS NULL)`,
    ),
  ],
);

/**
 * Services of a booking (spec §5.1) with a snapshot of name, duration and price at booking
 * time, so later catalog edits never change past bookings. R1 creates exactly one per booking.
 */
export const bookingItems = pgTable(
  'booking_items',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    bookingId: uuid('booking_id')
      .notNull()
      .references(() => bookings.id, { onDelete: 'cascade' }),
    serviceId: uuid('service_id')
      .notNull()
      .references(() => services.id, { onDelete: 'restrict' }),
    serviceName: jsonb('service_name').$type<{ pl: string; en: string }>().notNull(),
    durationMin: integer('duration_min').notNull(),
    priceType: servicePriceType('price_type').notNull(),
    priceMinor: integer('price_minor'),
    sortOrder: smallint('sort_order').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('booking_items_booking_id_idx').on(t.bookingId),
    index('booking_items_service_id_idx').on(t.serviceId),
    check('booking_items_duration_positive', sql`${t.durationMin} > 0`),
    check(
      'booking_items_price_matches_type',
      sql`(${t.priceType} = 'ON_REQUEST' AND ${t.priceMinor} IS NULL) OR (${t.priceType} <> 'ON_REQUEST' AND ${t.priceMinor} IS NOT NULL AND ${t.priceMinor} >= 0)`,
    ),
  ],
);

/** Why an online booking by a known client was refused (spec §8). */
export const bookingRejectionReason = pgEnum('booking_rejection_reason', [
  'BLOCKED',
  'PHONE_LIMIT',
]);

/**
 * Refused online booking attempts of known clients (spec §8), shown on the client card so the
 * admin knows why a guest could not book. The guest only ever sees a neutral message.
 * Honeypot and IP-limit rejections are not stored here (no trustworthy client).
 */
export const bookingRejections = pgTable(
  'booking_rejections',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    clientId: uuid('client_id')
      .notNull()
      .references(() => clients.id, { onDelete: 'cascade' }),
    reason: bookingRejectionReason('reason').notNull(),
    serviceId: uuid('service_id').references(() => services.id, { onDelete: 'set null' }),
    requestedStartsAt: timestamp('requested_starts_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('booking_rejections_client_id_created_at_idx').on(t.clientId, t.createdAt)],
);
