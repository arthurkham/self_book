import { z } from 'zod';

import { parseEncryptionKeys } from '../crypto/encryption-keys';

/** Deployments that may create an admin with a pre-set TOTP secret (ADR-0004). */
export const LOCAL_PROFILES = ['local', 'demo', 'e2e'] as const;

const EnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(3001),
    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
    /**
     * How long a request waits for a new database connection before failing. Short in production
     * so an unreachable database fails fast; tests raise it because many PostgreSQL containers
     * start in parallel and opening a connection can take seconds.
     */
    DB_CONNECT_TIMEOUT_MS: z.coerce.number().int().positive().default(3_000),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
    /** Public origin of the app (scheme + host + port). State-changing requests must carry it. */
    APP_ORIGIN: z.url().transform((u) => new URL(u).origin),
    /** `Secure` flag on the session cookie. Off only for plain-http local runs (Safari). */
    COOKIE_SECURE: z.stringbool().default(true),
    /** One-time SUPER_ADMIN bootstrap (spec §2.2). Ignored once a SUPER_ADMIN exists. */
    BOOTSTRAP_ADMIN_EMAIL: z.email().optional(),
    BOOTSTRAP_ADMIN_PASSWORD: z.string().min(12).max(256).optional(),
    /**
     * Creates the SUPER_ADMIN with TOTP already enabled (RFC 4648 Base32, 20 bytes): local, demo
     * and E2E only, see `APP_PROFILE`. Never set in production (ADR-0004).
     */
    BOOTSTRAP_ADMIN_TOTP_SECRET: z
      .string()
      .regex(/^[A-Z2-7]{32}$/, 'Expected 32 Base32 characters (RFC 4648, 20 bytes, no padding)')
      .optional(),
    /** The deployment (spec §14). Gates `BOOTSTRAP_ADMIN_TOTP_SECRET`. */
    APP_PROFILE: z.enum([...LOCAL_PROFILES, 'production']).optional(),
    /** Field encryption keys (spec §14); required, parsed at start. */
    ENCRYPTION_KEYS: z.string().transform((raw, ctx) => {
      try {
        return parseEncryptionKeys(raw);
      } catch (err) {
        ctx.addIssue({ code: 'custom', message: (err as Error).message });
        return z.NEVER;
      }
    }),
    /**
     * Outgoing email (spec §15). Without `SMTP_HOST` no email is sent: a warning is logged and
     * health reports `mailer: degraded`. Local default: Mailpit on localhost:1025.
     */
    SMTP_HOST: z.string().optional(),
    SMTP_PORT: z.coerce.number().int().positive().default(587),
    /** Implicit TLS (usually port 465). Port 587 upgrades with STARTTLS when offered. */
    SMTP_SECURE: z.stringbool().default(false),
    SMTP_USER: z.string().optional(),
    SMTP_PASSWORD: z.string().optional(),
    /** Sender, e.g. `Studio Anna <rezerwacje@studio-anna.pl>`. Required with `SMTP_HOST`. */
    MAIL_FROM: z.string().optional(),
    /**
     * Second recipient of the most serious security alerts (recovery-code login, new
     * authenticator, Break-Glass; ADR-0005), e.g. the developer who maintains the installation.
     * Optional until production (ticket 21).
     */
    SECURITY_ALERT_EMAIL: z.email().optional(),
    /** First retry delay of background jobs; doubles on every attempt. Tests use 1. */
    JOB_RETRY_DELAY_SECONDS: z.coerce.number().int().min(1).default(30),
    /** How often idle workers poll for jobs. Tests use 0.5. */
    JOB_POLL_SECONDS: z.coerce.number().min(0.5).default(2),
    /**
     * How long startup waits for the job queue before the API starts serving anyway, degraded
     * (ticket 15b). Within the wait no request is served, so no event can be lost.
     */
    QUEUE_START_WAIT_SECONDS: z.coerce.number().min(0).default(15),
  })
  .refine(
    (e) => (e.BOOTSTRAP_ADMIN_EMAIL === undefined) === (e.BOOTSTRAP_ADMIN_PASSWORD === undefined),
    {
      message: 'BOOTSTRAP_ADMIN_EMAIL and BOOTSTRAP_ADMIN_PASSWORD must be set together',
      path: ['BOOTSTRAP_ADMIN_PASSWORD'],
    },
  )
  .refine(
    (e) =>
      e.BOOTSTRAP_ADMIN_TOTP_SECRET === undefined ||
      (LOCAL_PROFILES as readonly string[]).includes(e.APP_PROFILE ?? ''),
    {
      message: 'BOOTSTRAP_ADMIN_TOTP_SECRET is allowed only with APP_PROFILE=local, demo or e2e',
      path: ['BOOTSTRAP_ADMIN_TOTP_SECRET'],
    },
  )
  .refine((e) => e.SMTP_HOST === undefined || e.MAIL_FROM !== undefined, {
    message: 'MAIL_FROM is required when SMTP_HOST is set',
    path: ['MAIL_FROM'],
  })
  .refine((e) => (e.SMTP_USER === undefined) === (e.SMTP_PASSWORD === undefined), {
    message: 'SMTP_USER and SMTP_PASSWORD must be set together',
    path: ['SMTP_PASSWORD'],
  });

export type Env = z.infer<typeof EnvSchema>;

/**
 * Parses and validates the process environment. Fails fast on startup if something is missing.
 * Empty values count as unset (Compose turns `${VAR:-}` into an empty string).
 */
export function parseEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const defined = Object.fromEntries(Object.entries(source).filter(([, value]) => value !== ''));
  const result = EnvSchema.safeParse(defined);
  if (!result.success) {
    const issues = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment: ${issues}`);
  }
  return result.data;
}

export const ENV = Symbol('ENV');
