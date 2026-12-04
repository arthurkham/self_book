import type { INestApplication } from '@nestjs/common';
import {
  ApiErrorSchema,
  MeResponseSchema,
  RecoveryCodesResponseSchema,
  StageResponseSchema,
  TotpSetupStartResponseSchema,
} from '@selfbook/contracts';
import { Pool } from 'pg';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { AuthService } from '../src/auth/auth.service';
import { PasswordService } from '../src/auth/password.service';
import { SessionService } from '../src/auth/session.service';
import { totpCode } from '../src/auth/totp';
import { createTestApp, TEST_ORIGIN, testClock } from './support/app';
import { nextTotpCode, sessionCookieOf } from './support/auth';
import { migrateTestDatabase, startTestDatabase, type TestDatabase } from './support/database';

// As in production: no pre-set TOTP secret, so the admin goes through the first-login wizard.
const ADMIN = { email: 'owner@example.com', password: 'bootstrap-password-123' };
const NEW_PASSWORD = 'a much longer passphrase for the salon';

describe('login stages (ticket 17)', () => {
  let db: TestDatabase;
  let pool: Pool;
  let app: INestApplication;
  let ip = 0;

  const http = () => request(app.getHttpServer());
  /** A new client IP per call (trusted X-Forwarded-For): per-IP limits stay out of the way. */
  const nextIp = () => `198.51.100.${++ip}`;
  const login = (password = ADMIN.password, from = nextIp()) =>
    http()
      .post('/api/auth/login')
      .set('Origin', TEST_ORIGIN)
      .set('X-Forwarded-For', from)
      .send({ email: ADMIN.email, password });
  const post = (path: string, cookie: string, body: object = {}, from = nextIp()) =>
    http()
      .post(`/api/auth${path}`)
      .set('Origin', TEST_ORIGIN)
      .set('Cookie', cookie)
      .set('X-Forwarded-For', from)
      .send(body);
  const me = (cookie: string) => http().get('/api/auth/me').set('Cookie', cookie);
  const stageOf = (res: request.Response) => StageResponseSchema.parse(res.body).stage;
  const errorOf = (res: request.Response) => ApiErrorSchema.parse(res.body).error;
  const secretOf = (uri: string) => new URL(uri).searchParams.get('secret')!;

  /** Password → new password; returns the cookie (stage `TOTP_SETUP`). */
  async function passwordChanged(): Promise<string> {
    const cookie = sessionCookieOf(await login());
    expect(stageOf(await post('/password', cookie, { newPassword: NEW_PASSWORD }))).toBe(
      'TOTP_SETUP',
    );
    return cookie;
  }

  /** … → TOTP enabled; returns the cookie (stage `RECOVERY_CODES`) and the secret. */
  async function totpEnabled(): Promise<{ cookie: string; secret: string }> {
    const cookie = await passwordChanged();
    const start = await post('/totp/setup/start', cookie);
    const secret = secretOf(TotpSetupStartResponseSchema.parse(start.body).otpauthUri);
    const res = await post('/totp/setup', cookie, { code: nextTotpCode(app, secret) });
    expect(stageOf(res)).toBe('RECOVERY_CODES');
    return { cookie, secret };
  }

  /**
   * Sends the requests while another connection holds the locks of `lock`, waits until all of
   * them wait for a lock, runs `during` and lets them go on.
   */
  async function whileLocked(
    lock: string,
    send: (() => PromiseLike<request.Response>)[],
    during: () => Promise<unknown> = async () => {},
  ): Promise<request.Response[]> {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(lock);
      const responses = Promise.all(send.map((request) => Promise.resolve(request())));
      await vi.waitFor(async () => {
        const waiting = await pool.query(
          `SELECT 1 FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock'`,
        );
        expect(waiting.rowCount).toBe(send.length);
      });
      await during();
      await client.query('COMMIT');
      return await responses;
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  }

  beforeAll(async () => {
    db = await startTestDatabase();
    await migrateTestDatabase(db.url);
    pool = new Pool({ connectionString: db.url });
  });

  afterAll(async () => {
    await pool?.end();
    await db?.stop();
  });

  // A fresh app per test (in-memory limits) and a fresh, unconfigured admin.
  beforeEach(async () => {
    app = await createTestApp(db.url, {
      env: { BOOTSTRAP_ADMIN_EMAIL: ADMIN.email, BOOTSTRAP_ADMIN_PASSWORD: ADMIN.password },
    });
    const hash = await app.get(PasswordService).hash(ADMIN.password);
    await pool.query(
      `UPDATE users SET password_hash = $1, must_change_password = true, totp_secret_enc = NULL,
              totp_enabled_at = NULL, totp_last_step = NULL,
              recovery_codes_confirmed_batch_id = NULL, recovery_codes_waived_at = NULL`,
      [hash],
    );
  });

  afterEach(async () => {
    await app?.close();
    await pool.query('DELETE FROM sessions; DELETE FROM recovery_codes; DELETE FROM audit_logs;');
  });

  it('walks the first login: new password → authenticator → recovery codes → FULL', async () => {
    const res = await login();
    expect(stageOf(res)).toBe('PASSWORD_CHANGE');
    const cookie = sessionCookieOf(res);
    expect(MeResponseSchema.parse((await me(cookie)).body)).toEqual({ stage: 'PASSWORD_CHANGE' });
    // Nothing else is reachable before the login is finished.
    const panel = await http().get('/api/admin/salon-settings').set('Cookie', cookie);
    expect(panel.status).toBe(401);
    expect(errorOf(panel)).toMatchObject({
      code: 'STAGE_REQUIRED',
      details: { stage: 'PASSWORD_CHANGE' },
    });
    expect(errorOf(await post('/totp/setup/start', cookie)).code).toBe('STAGE_REQUIRED');

    expect(stageOf(await post('/password', cookie, { newPassword: NEW_PASSWORD }))).toBe(
      'TOTP_SETUP',
    );
    const start = await post('/totp/setup/start', cookie);
    expect(start.headers['cache-control']).toBe('no-store');
    const uri = TotpSetupStartResponseSchema.parse(start.body).otpauthUri;
    expect(uri).toMatch(/^otpauth:\/\/totp\/selfbook:owner%40example\.com\?/);
    expect(new URL(uri).searchParams.get('issuer')).toBe('selfbook');
    const secret = secretOf(uri);
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);

    const code = nextTotpCode(app, secret);
    expect(stageOf(await post('/totp/setup', cookie, { code }))).toBe('RECOVERY_CODES');
    const user = await pool.query(
      'SELECT must_change_password, totp_secret_enc, totp_last_step FROM users',
    );
    expect(user.rows[0].must_change_password).toBe(false);
    expect(user.rows[0].totp_secret_enc).toMatch(/^v1:/);
    expect(user.rows[0].totp_secret_enc).not.toContain(secret);
    expect(Number(user.rows[0].totp_last_step)).toBe(Math.floor(testClock(app).now() / 30_000));
    const draft = await pool.query('SELECT totp_pending_secret_enc FROM sessions');
    expect(draft.rows[0].totp_pending_secret_enc).toBeNull();

    const issued = await post('/recovery-codes', cookie);
    expect(issued.headers['cache-control']).toBe('no-store');
    const { batchId, codes, email, salonName } = RecoveryCodesResponseSchema.parse(issued.body);
    expect({ email, salonName }).toEqual({ email: ADMIN.email, salonName: 'selfbook' });
    expect(new Set(codes).size).toBe(8);
    const stored = await pool.query('SELECT code_hash FROM recovery_codes');
    expect(stored.rows).toHaveLength(8);
    for (const row of stored.rows) expect(row.code_hash).toMatch(/^\$argon2id\$/);

    const done = await post('/recovery-codes/confirm', cookie, { batchId });
    expect(stageOf(done)).toBe('FULL');
    const full = sessionCookieOf(done);
    expect(full).not.toBe(cookie);
    expect((await me(cookie)).status).toBe(401);
    expect(MeResponseSchema.parse((await me(full)).body)).toEqual({
      stage: 'FULL',
      email: ADMIN.email,
      loginMethod: 'PASSWORD_TOTP',
      recoveryCodesLeft: 8,
    });
    const sessions = await pool.query('SELECT stage, expires_at - created_at AS ttl FROM sessions');
    expect(sessions.rows).toEqual([{ stage: 'FULL', ttl: expect.objectContaining({ days: 30 }) }]);

    // Events of one transaction share `occurred_at`: the type settles their order.
    const audit = await pool.query(
      'SELECT event_type FROM audit_logs ORDER BY occurred_at, event_type',
    );
    expect(audit.rows.map((r) => r.event_type)).toEqual([
      'auth.login.password_accepted',
      'auth.password.changed',
      'auth.totp.enabled',
      'auth.recovery_codes.issued',
      'auth.login.succeeded',
      'auth.recovery_codes.confirmed',
    ]);

    // The next login asks for the code only.
    const again = await login(NEW_PASSWORD);
    expect(stageOf(again)).toBe('TOTP_VERIFY');
    const verified = await post('/totp/verify', sessionCookieOf(again), {
      code: nextTotpCode(app, secret),
    });
    expect(stageOf(verified)).toBe('FULL');
  });

  it('rejects a weak new password with the reason on the field', async () => {
    const cookie = sessionCookieOf(await login());
    for (const [newPassword, reason] of [
      ['short', 'TOO_SHORT'],
      ['x'.repeat(257), 'TOO_LONG'],
      ['OWNER@example.com', 'CONTAINS_EMAIL'],
      ['qwerty123456', 'COMMON'],
      [ADMIN.password, 'SAME_AS_CURRENT'],
    ]) {
      const res = await post('/password', cookie, { newPassword });
      expect(res.status).toBe(400);
      expect(errorOf(res)).toMatchObject({
        code: 'VALIDATION_ERROR',
        fields: [{ path: 'newPassword', message: reason }],
      });
    }
    expect(MeResponseSchema.parse((await me(cookie)).body).stage).toBe('PASSWORD_CHANGE');
  });

  it('revokes the other sessions of the user on a password change', async () => {
    const { rows } = await pool.query('SELECT id FROM users');
    const other = await app.get(SessionService).create(rows[0].id, {}, 'FULL');
    await passwordChanged();
    expect((await me(`sid=${other.token}`)).status).toBe(401);
    expect((await pool.query('SELECT count(*)::int AS n FROM sessions')).rows[0].n).toBe(1);
  });

  it('returns the same draft secret on every call of a session, also in parallel', async () => {
    await pool.query(
      `INSERT INTO salon_settings (id, data) VALUES (1, '{"name": "Studio Anna"}')
       ON CONFLICT (id) DO UPDATE SET data = excluded.data`,
    );
    const cookie = await passwordChanged();
    const parallel = await Promise.all([1, 2, 3].map(() => post('/totp/setup/start', cookie)));
    const uris = parallel.map((r) => TotpSetupStartResponseSchema.parse(r.body).otpauthUri);
    uris.push(
      TotpSetupStartResponseSchema.parse((await post('/totp/setup/start', cookie)).body).otpauthUri,
    );
    expect(new Set(uris).size).toBe(1);
    expect(uris[0]).toMatch(/^otpauth:\/\/totp\/Studio%20Anna:/);
    const draft = await pool.query('SELECT totp_pending_secret_enc FROM sessions');
    expect(draft.rows[0].totp_pending_secret_enc).toMatch(/^v1:/);
    await pool.query('DELETE FROM salon_settings');
  });

  it('continues an interrupted wizard from the user, with a new draft and a code check', async () => {
    const first = await passwordChanged();
    const firstUri = TotpSetupStartResponseSchema.parse(
      (await post('/totp/setup/start', first)).body,
    ).otpauthUri;

    // Login again before the TOTP was confirmed: setup again, with another secret.
    const second = sessionCookieOf(await login(NEW_PASSWORD));
    expect(MeResponseSchema.parse((await me(second)).body).stage).toBe('TOTP_SETUP');
    const secondUri = TotpSetupStartResponseSchema.parse(
      (await post('/totp/setup/start', second)).body,
    ).otpauthUri;
    expect(secondUri).not.toBe(firstUri);
    const secret = secretOf(secondUri);
    await post('/totp/setup', second, { code: nextTotpCode(app, secret) });

    // TOTP on, recovery codes never confirmed: the code first, then the codes.
    const third = await login(NEW_PASSWORD);
    expect(stageOf(third)).toBe('TOTP_VERIFY');
    const cookie = sessionCookieOf(third);
    expect(errorOf(await post('/recovery-codes', cookie)).code).toBe('STAGE_REQUIRED');
    const verified = await post('/totp/verify', cookie, { code: nextTotpCode(app, secret) });
    expect(stageOf(verified)).toBe('RECOVERY_CODES');
    // Same session, no new cookie until the login is FULL.
    expect(verified.headers['set-cookie']).toBeUndefined();
  });

  it('accepts a code once: the code of the setup step cannot log in again', async () => {
    const { cookie, secret } = await totpEnabled();
    const used = totpCode(secret, testClock(app).now());
    const { batchId } = RecoveryCodesResponseSchema.parse(
      (await post('/recovery-codes', cookie)).body,
    );
    await post('/recovery-codes/confirm', cookie, { batchId });

    const res = await login(NEW_PASSWORD);
    const replay = await post('/totp/verify', sessionCookieOf(res), { code: used });
    expect(replay.status).toBe(401);
    expect(errorOf(replay).code).toBe('INVALID_CODE');
  });

  it('closes the session after the 5th wrong code and clears the cookie', async () => {
    const { secret } = await totpEnabled();
    const cookie = sessionCookieOf(await login(NEW_PASSWORD));
    const wrong = totpCode(secret, testClock(app).now() + 10 * 60_000);
    for (let i = 1; i <= 4; i++) {
      const res = await post('/totp/verify', cookie, { code: wrong });
      expect(errorOf(res).code).toBe('INVALID_CODE');
    }
    const attempts = await pool.query(
      `SELECT failed_attempts FROM sessions WHERE stage = 'TOTP_VERIFY'`,
    );
    expect(attempts.rows[0].failed_attempts).toBe(4);
    const fifth = await post('/totp/verify', cookie, { code: wrong });
    expect(fifth.status).toBe(401);
    expect(errorOf(fifth).code).toBe('UNAUTHENTICATED');
    expect(([] as string[]).concat(fifth.headers['set-cookie'] ?? []).join()).toMatch(/sid=;/);
    expect((await me(cookie)).status).toBe(401);
  });

  it('confirms only the current set of recovery codes', async () => {
    const { cookie } = await totpEnabled();
    const a = RecoveryCodesResponseSchema.parse((await post('/recovery-codes', cookie)).body);
    const b = RecoveryCodesResponseSchema.parse((await post('/recovery-codes', cookie)).body);
    const stale = await post('/recovery-codes/confirm', cookie, { batchId: a.batchId });
    expect(stale.status).toBe(409);
    expect(errorOf(stale).code).toBe('STALE_BATCH');
    const batches = await pool.query('SELECT DISTINCT batch_id FROM recovery_codes');
    expect(batches.rows).toEqual([{ batch_id: b.batchId }]);
    expect(stageOf(await post('/recovery-codes/confirm', cookie, { batchId: b.batchId }))).toBe(
      'FULL',
    );
  });

  it('finishes a login once when the last step is sent twice in parallel', async () => {
    const { cookie } = await totpEnabled();
    const { batchId } = RecoveryCodesResponseSchema.parse(
      (await post('/recovery-codes', cookie)).body,
    );
    const results = await Promise.all(
      [1, 2].map(() => post('/recovery-codes/confirm', cookie, { batchId })),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 401]);
    const full = await pool.query(`SELECT count(*)::int AS n FROM sessions WHERE stage = 'FULL'`);
    expect(full.rows[0].n).toBe(1);
  });

  it('limits TOTP attempts per IP (10 in 15 min over both endpoints)', async () => {
    const { secret } = await totpEnabled();
    const wrong = totpCode(secret, testClock(app).now() + 10 * 60_000);
    const from = '203.0.113.50';
    // Wrong codes over three sessions (4 + 4 + 2), all from one IP.
    for (const n of [4, 4, 2]) {
      const cookie = sessionCookieOf(await login(NEW_PASSWORD));
      for (let i = 0; i < n; i++) {
        expect((await post('/totp/verify', cookie, { code: wrong }, from)).status).toBe(401);
      }
    }
    const cookie = sessionCookieOf(await login(NEW_PASSWORD));
    const blocked = await post('/totp/verify', cookie, { code: nextTotpCode(app, secret) }, from);
    expect(blocked.status).toBe(429);
    // Another IP is not blocked.
    expect(stageOf(await post('/totp/verify', cookie, { code: nextTotpCode(app, secret) }))).toBe(
      'RECOVERY_CODES',
    );
  });

  it('limits wrong codes per user (20 in 15 min over all sessions and IPs)', async () => {
    const { secret } = await totpEnabled();
    const wrong = totpCode(secret, testClock(app).now() + 10 * 60_000);
    for (let s = 0; s < 5; s++) {
      const cookie = sessionCookieOf(await login(NEW_PASSWORD));
      for (let i = 0; i < 4; i++) {
        expect((await post('/totp/verify', cookie, { code: wrong })).status).toBe(401);
      }
    }
    const cookie = sessionCookieOf(await login(NEW_PASSWORD));
    const blocked = await post('/totp/verify', cookie, { code: nextTotpCode(app, secret) });
    expect(blocked.status).toBe(429);
  });

  it('deletes expired unfinished sessions of the user at the next login', async () => {
    const cookie = await passwordChanged();
    await post('/totp/setup/start', cookie);
    await pool.query(
      `UPDATE sessions SET created_at = now() - interval '20 minutes',
              expires_at = now() - interval '5 minutes'`,
    );
    await login(NEW_PASSWORD);
    const rows = await pool.query('SELECT totp_pending_secret_enc FROM sessions');
    expect(rows.rows).toEqual([{ totp_pending_secret_enc: null }]);
  });

  it('never gives the old password a session once the password has been changed', async () => {
    const cookie = sessionCookieOf(await login());
    const passwords = app.get(PasswordService);
    const verify = passwords.verifyTyped.bind(passwords);
    let release!: () => void;
    let verified!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const reached = new Promise<void>((resolve) => (verified = resolve));
    vi.spyOn(passwords, 'verifyTyped').mockImplementationOnce(async (hash, password) => {
      const ok = await verify(hash, password);
      verified();
      await gate;
      return ok;
    });

    // A second login with the old password is verified, then the password changes.
    const late = Promise.resolve(login());
    await reached;
    expect(stageOf(await post('/password', cookie, { newPassword: NEW_PASSWORD }))).toBe(
      'TOTP_SETUP',
    );
    release();
    const res = await late;
    expect(res.status).toBe(401);
    expect(errorOf(res).code).toBe('INVALID_CREDENTIALS');
    expect((await pool.query('SELECT count(*)::int AS n FROM sessions')).rows[0].n).toBe(1);
  });

  it('changes the password once when two sessions send a new one in parallel', async () => {
    const cookies = [sessionCookieOf(await login()), sessionCookieOf(await login())];
    const results = await Promise.all(
      cookies.map((cookie, i) =>
        post('/password', cookie, { newPassword: `${NEW_PASSWORD} ${i}` }),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 401]);
    expect((await pool.query('SELECT count(*)::int AS n FROM sessions')).rows[0].n).toBe(1);
    const winner = results.findIndex((r) => r.status === 200);
    expect((await login(`${NEW_PASSWORD} ${winner}`)).status).toBe(200);
  });

  it('keeps one set of recovery codes when two are issued in parallel', async () => {
    const { cookie } = await totpEnabled();
    await post('/recovery-codes', cookie);
    // Both requests are past their reads and wait to replace the stored set.
    const results = await whileLocked(
      'SELECT * FROM recovery_codes FOR UPDATE',
      [1, 2].map(() => () => post('/recovery-codes', cookie)),
    );
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    const stored = await pool.query(
      'SELECT batch_id, count(*)::int AS n FROM recovery_codes GROUP BY batch_id',
    );
    expect(stored.rows).toEqual([{ batch_id: expect.any(String), n: 8 }]);
  });

  it('does not finish a login with a set that is replaced while it is confirmed', async () => {
    const { cookie } = await totpEnabled();
    const { batchId } = RecoveryCodesResponseSchema.parse(
      (await post('/recovery-codes', cookie)).body,
    );
    const [confirmed, issued] = await Promise.all([
      post('/recovery-codes/confirm', cookie, { batchId }),
      post('/recovery-codes', cookie),
    ]);
    const stored = await pool.query('SELECT DISTINCT batch_id FROM recovery_codes');
    expect(stored.rows).toHaveLength(1);
    if (confirmed.status === 200) {
      expect(issued.status).toBe(401);
      expect(stored.rows[0].batch_id).toBe(batchId);
    } else {
      expect(confirmed.status).toBe(409);
      expect(issued.status).toBe(200);
    }
  });

  it('cannot replace the confirmed set from another unfinished session', async () => {
    const { cookie, secret } = await totpEnabled();
    const other = sessionCookieOf(await login(NEW_PASSWORD));
    await post('/totp/verify', other, { code: nextTotpCode(app, secret) });
    const { batchId } = RecoveryCodesResponseSchema.parse(
      (await post('/recovery-codes', cookie)).body,
    );
    expect(stageOf(await post('/recovery-codes/confirm', cookie, { batchId }))).toBe('FULL');
    expect((await post('/recovery-codes', other)).status).toBe(401);
    const stored = await pool.query('SELECT DISTINCT batch_id FROM recovery_codes');
    expect(stored.rows).toEqual([{ batch_id: batchId }]);
    const audit = await pool.query(
      `SELECT details FROM audit_logs WHERE event_type = 'auth.recovery_codes.confirmed'`,
    );
    expect(audit.rows).toEqual([{ details: { revokedSessions: 1, saved: false, renewal: null } }]);
  });

  it('does not finish a login whose session expires during the last step', async () => {
    const { cookie } = await totpEnabled();
    const { batchId } = RecoveryCodesResponseSchema.parse(
      (await post('/recovery-codes', cookie)).body,
    );
    const [res] = await whileLocked(
      'SELECT id FROM users FOR UPDATE',
      [() => post('/recovery-codes/confirm', cookie, { batchId })],
      () =>
        pool.query(`UPDATE sessions SET created_at = now() - interval '20 minutes',
                           expires_at = now() - interval '1 second'`),
    );
    expect(res!.status).toBe(401);
    const full = await pool.query(`SELECT count(*)::int AS n FROM sessions WHERE stage = 'FULL'`);
    expect(full.rows[0].n).toBe(0);
  });

  it('does not accept a code once the session has reached the limit of wrong codes', async () => {
    const { secret } = await totpEnabled();
    const cookie = sessionCookieOf(await login(NEW_PASSWORD));
    const code = nextTotpCode(app, secret);
    const [res] = await whileLocked(
      'SELECT id FROM users FOR UPDATE',
      [() => post('/totp/verify', cookie, { code })],
      () => pool.query(`UPDATE sessions SET failed_attempts = 5 WHERE stage = 'TOTP_VERIFY'`),
    );
    expect(res!.status).toBe(401);
    expect(errorOf(res!).code).toBe('UNAUTHENTICATED');
  });

  it.each([
    ['outside the BMP, 512 UTF-16 code units', '\u{1F511}\u{1F40E}'.repeat(128)],
    ['typed decomposed, longer than 256 before NFC', 'e\u0301a\u0300'.repeat(100)],
  ])('logs in with a long new password: %s', async (_name, newPassword) => {
    const cookie = sessionCookieOf(await login());
    expect(stageOf(await post('/password', cookie, { newPassword }))).toBe('TOTP_SETUP');
    expect(stageOf(await login(newPassword))).toBe('TOTP_SETUP');
  });

  it.each([
    ['before the draft exists', false],
    ['once the draft exists', true],
  ])('gives no TOTP draft to a session that expired after the guard: %s', async (_name, draft) => {
    const cookie = await passwordChanged();
    if (draft) await post('/totp/setup/start', cookie);
    const sessions = app.get(SessionService);
    const resolve = sessions.resolve.bind(sessions);
    vi.spyOn(sessions, 'resolve').mockImplementationOnce(async (token) => {
      const auth = await resolve(token);
      await pool.query(`UPDATE sessions SET created_at = now() - interval '20 minutes',
                               expires_at = now() - interval '1 second'`);
      return auth;
    });
    const res = await post('/totp/setup/start', cookie);
    expect(res.status).toBe(401);
    expect(errorOf(res).code).toBe('UNAUTHENTICATED');
    const stored = await pool.query('SELECT totp_pending_secret_enc FROM sessions');
    expect(stored.rows[0].totp_pending_secret_enc === null).toBe(!draft);
  });

  it('keeps the limit of wrong codes per user when they arrive in parallel', async () => {
    const { secret } = await totpEnabled();
    const wrong = totpCode(secret, testClock(app).now() + 10 * 60_000);
    // 19 wrong codes of the 20, then four more at once.
    for (const n of [4, 4, 4, 4, 3]) {
      const cookie = sessionCookieOf(await login(NEW_PASSWORD));
      for (let i = 0; i < n; i++) await post('/totp/verify', cookie, { code: wrong });
    }
    const cookies: string[] = [];
    for (let i = 0; i < 4; i++) cookies.push(sessionCookieOf(await login(NEW_PASSWORD)));
    // Slow reads after the limit check, so that all four are in flight together.
    const service = app.get(AuthService) as unknown as { user(id: string): Promise<unknown> };
    const read = service.user.bind(service);
    vi.spyOn(service, 'user').mockImplementation(async (id) => {
      await new Promise((resolve) => setTimeout(resolve, 300));
      return read(id);
    });
    const results = await Promise.all(
      cookies.map((cookie) => post('/totp/verify', cookie, { code: wrong })),
    );
    expect(results.map((r) => r.status).sort()).toEqual([401, 429, 429, 429]);
  });
});
