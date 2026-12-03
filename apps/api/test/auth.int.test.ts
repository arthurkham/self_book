import { Controller, Get, type INestApplication } from '@nestjs/common';
import { ApiErrorSchema, MeResponseSchema } from '@selfbook/contracts';
import { Pool } from 'pg';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { AuthenticatedOnly, RequirePermission } from '../src/auth/access.decorators';
import { BootstrapAdminService } from '../src/auth/bootstrap-admin.service';
import { LOGIN_RATE_LIMIT } from '../src/auth/auth.controller';
import { PasswordService } from '../src/auth/password.service';
import { hashSessionToken } from '../src/auth/session-token';
import { createTestApp, TEST_ORIGIN } from './support/app';
import { migrateTestDatabase, startTestDatabase, type TestDatabase } from './support/database';

const ADMIN_EMAIL = 'owner@example.com';
const ADMIN_PASSWORD = 'correct horse battery staple';
const BOOTSTRAP_ENV = {
  BOOTSTRAP_ADMIN_EMAIL: ADMIN_EMAIL,
  BOOTSTRAP_ADMIN_PASSWORD: ADMIN_PASSWORD,
};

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

/** Extracts the raw `sid=<token>` pair from a response's Set-Cookie header. */
function sessionCookie(res: request.Response): string {
  const header = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
  const sid = header.find((c) => c.startsWith('sid='));
  if (!sid) throw new Error('No sid cookie set');
  return sid.split(';')[0]!;
}

describe('auth', () => {
  let db: TestDatabase;
  let pool: Pool;
  let app: INestApplication;

  const http = () => request(app.getHttpServer());
  const login = (email = ADMIN_EMAIL, password = ADMIN_PASSWORD) =>
    http().post('/api/auth/login').set('Origin', TEST_ORIGIN).send({ email, password });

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
                (SELECT count(*) FROM master_profiles m WHERE m.user_id = u.id)::int AS profiles
           FROM users u`,
      );
      expect(admins.rows).toHaveLength(1);
      expect(admins.rows[0]).toMatchObject({
        email: ADMIN_EMAIL,
        is_super_admin: true,
        must_change_password: true,
        profiles: 1,
      });
      expect(admins.rows[0].password_hash).toMatch(/^\$argon2id\$/);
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
      expect(MeResponseSchema.parse(res.body).user).toMatchObject({
        email: ADMIN_EMAIL,
        isSuperAdmin: true,
      });

      const setCookie = ([] as string[]).concat(res.headers['set-cookie'] ?? []).join('\n');
      expect(setCookie).toMatch(/sid=[A-Za-z0-9_-]{43};/);
      expect(setCookie).toMatch(/HttpOnly/);
      expect(setCookie).toMatch(/Secure/);
      expect(setCookie).toMatch(/SameSite=Strict/);
      expect(setCookie).toMatch(/Path=\//);

      const token = sessionCookie(res).slice('sid='.length);
      const rows = await pool.query('SELECT id_hash, expires_at - created_at AS ttl FROM sessions');
      expect(rows.rows).toHaveLength(1);
      expect(rows.rows[0].id_hash).toBe(hashSessionToken(token));
      expect(rows.rows[0].id_hash).not.toContain(token);
      expect(rows.rows[0].ttl).toMatchObject({ days: 30 });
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
      const cookie = sessionCookie(await login());
      const me = await http().get('/api/auth/me').set('Cookie', cookie);
      expect(me.status).toBe(200);
      expect(MeResponseSchema.parse(me.body).user.email).toBe(ADMIN_EMAIL);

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
      const cookie = sessionCookie(await login());
      await pool.query(sql);
      expect((await http().get('/api/auth/me').set('Cookie', cookie)).status).toBe(401);
      const rows = await pool.query('SELECT count(*)::int AS n FROM sessions');
      expect(rows.rows[0].n).toBe(0);
    });

    it('refreshes last_used_at at most once per minute', async () => {
      const cookie = sessionCookie(await login());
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
      const cookie = sessionCookie(await login());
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
      await pool.query(
        `INSERT INTO users (email, password_hash, is_super_admin) VALUES ('staff@example.com', $1, false)
         ON CONFLICT (email) DO NOTHING`,
        [hash],
      );
      return sessionCookie(await login('staff@example.com', 'staff-password-123'));
    }

    it('lets SUPER_ADMIN through permission checks', async () => {
      const cookie = sessionCookie(await login());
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

    it('denies routes that declare no access rule, even for SUPER_ADMIN', async () => {
      const cookie = sessionCookie(await login());
      expect((await http().get('/api/probe/undeclared').set('Cookie', cookie)).status).toBe(403);
    });
  });
});
