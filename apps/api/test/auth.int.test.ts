import { Controller, Get, type INestApplication } from '@nestjs/common';
import { ApiErrorSchema, MeResponseSchema, StageResponseSchema } from '@selfbook/contracts';
import { Pool } from 'pg';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { AuthenticatedOnly, RequirePermission } from '../src/auth/access.decorators';
import { BootstrapAdminService } from '../src/auth/bootstrap-admin.service';
import { LOGIN_RATE_LIMIT } from '../src/auth/auth.controller';
import { PasswordService } from '../src/auth/password.service';
import { SessionService } from '../src/auth/session.service';
import { hashSessionToken } from '../src/auth/session-token';
import { createTestApp, TEST_ORIGIN } from './support/app';
import { loginCookie, sessionCookieOf as sessionCookie, TEST_ADMIN_ENV } from './support/auth';
import { migrateTestDatabase, startTestDatabase, type TestDatabase } from './support/database';

const ADMIN_EMAIL = TEST_ADMIN_ENV.BOOTSTRAP_ADMIN_EMAIL;
const ADMIN_PASSWORD = TEST_ADMIN_ENV.BOOTSTRAP_ADMIN_PASSWORD;
/** The admin is created with TOTP enabled: a password login stops at `TOTP_VERIFY`. */
const BOOTSTRAP_ENV = TEST_ADMIN_ENV;

/** Routes used only to exercise the access guards. */
@Controller('probe')
class ProbeController {
  @Get('permission')
  @RequirePermission('probe:read:all')
  permission() {
    return { ok: true };
  }

  @Get('authenticated')
  @AuthenticatedOnly()
  authenticated() {
    return { ok: true };
  }

  /** No access rule on purpose: must be denied. */
  @Get('undeclared')
  undeclared() {
    return { ok: true };
  }
}

describe('auth', () => {
  let db: TestDatabase;
  let pool: Pool;
  let app: INestApplication;

  const http = () => request(app.getHttpServer());
  const login = (email = ADMIN_EMAIL, password = ADMIN_PASSWORD) =>
    http().post('/api/auth/login').set('Origin', TEST_ORIGIN).send({ email, password });
  /** Password + TOTP: a `FULL` session. */
  const fullLogin = () => loginCookie(app);

  beforeAll(async () => {
    db = await startTestDatabase();
    await migrateTestDatabase(db.url);
    pool = new Pool({ connectionString: db.url });
  });

  afterAll(async () => {
    await pool?.end();
    await db?.stop();
  });

  // A fresh app per test: rate-limit counters are in memory and must not leak between tests.
  beforeEach(async () => {
    app = await createTestApp(db.url, { env: BOOTSTRAP_ENV, controllers: [ProbeController] });
  });

  afterEach(async () => {
    await app?.close();
    await pool.query('DELETE FROM sessions');
  });

  describe('bootstrap', () => {
    it('creates exactly one SUPER_ADMIN with a master profile', async () => {
      const admins = await pool.query(
        `SELECT u.email, u.is_super_admin, u.must_change_password, u.password_hash,
                u.totp_secret_enc, u.totp_enabled_at IS NOT NULL AS totp,
                u.recovery_codes_waived_at IS NOT NULL AS waived,
                (SELECT count(*) FROM master_profiles m WHERE m.user_id = u.id)::int AS profiles
           FROM users u`,
      );
      expect(admins.rows).toHaveLength(1);
      // Pre-set TOTP secret (local profile): configured, no first-login wizard (ADR-0004).
      expect(admins.rows[0]).toMatchObject({
        email: ADMIN_EMAIL,
        is_super_admin: true,
        must_change_password: false,
        totp: true,
        waived: true,
        profiles: 1,
      });
      expect(admins.rows[0].password_hash).toMatch(/^\$argon2id\$/);
      // Stored encrypted, never as the Base32 secret.
      expect(admins.rows[0].totp_secret_enc).toMatch(/^v1:/);
      expect(admins.rows[0].totp_secret_enc).not.toContain(
        TEST_ADMIN_ENV.BOOTSTRAP_ADMIN_TOTP_SECRET,
      );
    });

    it('is idempotent and never overwrites the existing account', async () => {
      const before = await pool.query('SELECT password_hash FROM users');
      const second = await createTestApp(db.url, {
        env: {
          BOOTSTRAP_ADMIN_EMAIL: 'other@example.com',
          BOOTSTRAP_ADMIN_PASSWORD: 'another-password-123',
        },
      });
      try {
        expect(await second.get(BootstrapAdminService).run()).toBe('exists');
      } finally {
        await second.close();
      }
      const after = await pool.query('SELECT email, password_hash FROM users');
      expect(after.rows).toEqual([
        { email: ADMIN_EMAIL, password_hash: before.rows[0].password_hash },
      ]);
      const profiles = await pool.query('SELECT count(*)::int AS n FROM master_profiles');
      expect(profiles.rows[0].n).toBe(1);
    });
  });

  describe('login', () => {
    it('issues a hardened session cookie and stores only its hash', async () => {
      const res = await login();
      expect(res.status).toBe(200);
      expect(StageResponseSchema.parse(res.body)).toEqual({ stage: 'TOTP_VERIFY' });

      const setCookie = ([] as string[]).concat(res.headers['set-cookie'] ?? []).join('\n');
      expect(setCookie).toMatch(/sid=[A-Za-z0-9_-]{43};/);
      expect(setCookie).toMatch(/HttpOnly/);
      expect(setCookie).toMatch(/Secure/);
      expect(setCookie).toMatch(/SameSite=Strict/);
      expect(setCookie).toMatch(/Path=\//);

      const token = sessionCookie(res).slice('sid='.length);
      const rows = await pool.query(
        'SELECT id_hash, stage, expires_at - created_at AS ttl FROM sessions',
      );
      expect(rows.rows).toHaveLength(1);
      expect(rows.rows[0].id_hash).toBe(hashSessionToken(token));
      expect(rows.rows[0].id_hash).not.toContain(token);
      // An unfinished session lives 15 minutes (spec §2.3).
      expect(rows.rows[0]).toMatchObject({ stage: 'TOTP_VERIFY', ttl: { minutes: 15 } });
    });

    it('gives a FULL session the normal 30-day lifetime', async () => {
      await fullLogin();
      const rows = await pool.query('SELECT stage, expires_at - created_at AS ttl FROM sessions');
      expect(rows.rows).toEqual([{ stage: 'FULL', ttl: expect.objectContaining({ days: 30 }) }]);
    });

    it('matches the email case-insensitively', async () => {
      const res = await login('  Owner@Example.COM ');
      expect(res.status).toBe(200);
    });

    it('rejects a wrong password and an unknown email identically', async () => {
      const wrong = await login(ADMIN_EMAIL, 'wrong password');
      const unknown = await login('nobody@example.com', ADMIN_PASSWORD);
      for (const res of [wrong, unknown]) {
        expect(res.status).toBe(401);
        expect(ApiErrorSchema.parse(res.body).error).toMatchObject({
          code: 'INVALID_CREDENTIALS',
          message: 'Invalid email or password',
        });
        expect(res.headers['set-cookie']).toBeUndefined();
      }
    });

    it('returns VALIDATION_ERROR with field paths for a malformed body', async () => {
      const res = await http()
        .post('/api/auth/login')
        .set('Origin', TEST_ORIGIN)
        .send({ email: 'not-an-email' });
      expect(res.status).toBe(400);
      const { error } = ApiErrorSchema.parse(res.body);
      expect(error.code).toBe('VALIDATION_ERROR');
      expect(error.fields?.map((f) => f.path).sort()).toEqual(['email', 'password']);
    });

    it('replaces the previous session on a new login', async () => {
      const first = sessionCookie(await login());
      const second = await http()
        .post('/api/auth/login')
        .set('Origin', TEST_ORIGIN)
        .set('Cookie', first)
        .send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
      expect(sessionCookie(second)).not.toBe(first);
      expect((await http().get('/api/auth/me').set('Cookie', first)).status).toBe(401);
      const rows = await pool.query('SELECT count(*)::int AS n FROM sessions');
      expect(rows.rows[0].n).toBe(1);
    });

    it(`is rate-limited to ${LOGIN_RATE_LIMIT.limit} attempts per IP`, async () => {
      for (let i = 0; i < LOGIN_RATE_LIMIT.limit; i++) {
        expect((await login(ADMIN_EMAIL, 'wrong password')).status).toBe(401);
      }
      const blocked = await login();
      expect(blocked.status).toBe(429);
      expect(ApiErrorSchema.parse(blocked.body).error.code).toBe('TOO_MANY_REQUESTS');

      // Behind Caddy the client IP comes from X-Forwarded-For: another client is not blocked.
      const other = await http()
        .post('/api/auth/login')
        .set('Origin', TEST_ORIGIN)
        .set('X-Forwarded-For', '203.0.113.7')
        .send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
      expect(other.status).toBe(200);
    });
  });

  describe('origin check', () => {
    it.each([
      ['missing', undefined],
      ['foreign', 'https://evil.example'],
    ])('rejects a state-changing request with a %s Origin', async (_, origin) => {
      const req = http().post('/api/auth/login');
      if (origin) req.set('Origin', origin);
      const res = await req.send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
      expect(res.status).toBe(403);
      expect(ApiErrorSchema.parse(res.body).error.code).toBe('ORIGIN_MISMATCH');
    });

    it('does not apply to safe methods', async () => {
      const res = await http().get('/api/health/live').set('Origin', 'https://evil.example');
      expect(res.status).toBe(200);
    });
  });

  describe('sessions', () => {
    it('authenticates /me with the cookie and rejects missing or forged cookies', async () => {
      const cookie = await fullLogin();
      const me = await http().get('/api/auth/me').set('Cookie', cookie);
      expect(me.status).toBe(200);
      expect(MeResponseSchema.parse(me.body)).toEqual({
        stage: 'FULL',
        email: ADMIN_EMAIL,
        loginMethod: 'PASSWORD_TOTP',
        // The test admin is pre-configured: no codes were ever issued.
        recoveryCodesLeft: null,
      });

      for (const bad of [undefined, 'sid=forged', `sid=${'A'.repeat(43)}`]) {
        const req = http().get('/api/auth/me');
        if (bad) req.set('Cookie', bad);
        const res = await req;
        expect(res.status).toBe(401);
        expect(ApiErrorSchema.parse(res.body).error.code).toBe('UNAUTHENTICATED');
      }
    });

    it.each([
      [
        'absolute',
        `UPDATE sessions SET created_at = now() - interval '31 days', expires_at = now() - interval '1 second'`,
      ],
      ['idle', `UPDATE sessions SET last_used_at = now() - interval '7 days 1 minute'`],
    ])('rejects and deletes a session past its %s timeout', async (_, sql) => {
      const cookie = await fullLogin();
      await pool.query(sql);
      expect((await http().get('/api/auth/me').set('Cookie', cookie)).status).toBe(401);
      const rows = await pool.query('SELECT count(*)::int AS n FROM sessions');
      expect(rows.rows[0].n).toBe(0);
    });

    it('refreshes last_used_at at most once per minute', async () => {
      const cookie = await fullLogin();
      await pool.query(`UPDATE sessions SET last_used_at = now() - interval '30 seconds'`);
      const recent = await pool.query('SELECT last_used_at FROM sessions');
      await http().get('/api/auth/me').set('Cookie', cookie);
      const unchanged = await pool.query('SELECT last_used_at FROM sessions');
      expect(unchanged.rows[0].last_used_at).toEqual(recent.rows[0].last_used_at);

      await pool.query(`UPDATE sessions SET last_used_at = now() - interval '2 minutes'`);
      await http().get('/api/auth/me').set('Cookie', cookie);
      const touched = await pool.query(
        `SELECT now() - last_used_at < interval '10 seconds' AS fresh FROM sessions`,
      );
      expect(touched.rows[0].fresh).toBe(true);
    });

    it('logout deletes the session and clears the cookie', async () => {
      const cookie = await fullLogin();
      const res = await http()
        .post('/api/auth/logout')
        .set('Origin', TEST_ORIGIN)
        .set('Cookie', cookie);
      expect(res.status).toBe(204);
      expect(([] as string[]).concat(res.headers['set-cookie'] ?? []).join()).toMatch(
        /sid=;.*Expires=Thu, 01 Jan 1970/,
      );
      expect((await http().get('/api/auth/me').set('Cookie', cookie)).status).toBe(401);
      const rows = await pool.query('SELECT count(*)::int AS n FROM sessions');
      expect(rows.rows[0].n).toBe(0);
    });

    it('logout without a session still succeeds', async () => {
      const res = await http().post('/api/auth/logout').set('Origin', TEST_ORIGIN);
      expect(res.status).toBe(204);
    });
  });

  describe('access guard', () => {
    async function loginAsStaff(): Promise<string> {
      const hash = await app.get(PasswordService).hash('staff-password-123');
      const { rows } = await pool.query(
        `INSERT INTO users (email, password_hash, is_super_admin) VALUES ('staff@example.com', $1, false)
         ON CONFLICT (email) DO UPDATE SET email = excluded.email RETURNING id`,
        [hash],
      );
      // The login stages are covered elsewhere: a FULL session for a user without the permission.
      const { token } = await app.get(SessionService).create(rows[0].id, {}, 'FULL');
      return `sid=${token}`;
    }

    it('lets SUPER_ADMIN through permission checks', async () => {
      const cookie = await fullLogin();
      expect((await http().get('/api/probe/permission').set('Cookie', cookie)).status).toBe(200);
    });

    it('rejects a signed-in user without the permission', async () => {
      const cookie = await loginAsStaff();
      expect((await http().get('/api/probe/authenticated').set('Cookie', cookie)).status).toBe(200);
      const res = await http().get('/api/probe/permission').set('Cookie', cookie);
      expect(res.status).toBe(403);
      expect(ApiErrorSchema.parse(res.body).error.code).toBe('FORBIDDEN');
    });

    it('requires a session for protected routes', async () => {
      expect((await http().get('/api/probe/permission')).status).toBe(401);
    });

    it('lets an unfinished session reach no protected route (STAGE_REQUIRED)', async () => {
      const cookie = sessionCookie(await login());
      for (const path of ['/api/probe/permission', '/api/probe/authenticated']) {
        const res = await http().get(path).set('Cookie', cookie);
        expect(res.status).toBe(401);
        expect(ApiErrorSchema.parse(res.body).error).toMatchObject({
          code: 'STAGE_REQUIRED',
          details: { stage: 'TOTP_VERIFY' },
        });
      }
    });

    it('denies routes that declare no access rule, even for SUPER_ADMIN', async () => {
      const cookie = await fullLogin();
      expect((await http().get('/api/probe/undeclared').set('Cookie', cookie)).status).toBe(403);
    });
  });
});
