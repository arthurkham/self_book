import type { INestApplication } from '@nestjs/common';
import {
  ApiErrorSchema,
  MeResponseSchema,
  StageResponseSchema,
  TotpSetupStartResponseSchema,
} from '@selfbook/contracts';
import { Pool } from 'pg';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { PasswordService } from '../src/auth/password.service';
import { QueueService } from '../src/queue/queue.service';
import { createTestApp, TEST_ORIGIN } from './support/app';
import {
  loginCookie,
  nextTotpCode,
  sessionCookieOf,
  TEST_ADMIN,
  TEST_ADMIN_ENV,
} from './support/auth';
import { migrateTestDatabase, startTestDatabase, type TestDatabase } from './support/database';
import { type FakeSmtp, startFakeSmtp } from './support/smtp';

const SECURITY_CONTACT = 'security@example.net';
const SUBJECT = 'Zmieniono hasło do panelu';
const NEW_PASSWORD = 'a brand new passphrase 42';
const OTHER_PASSWORD = 'another new passphrase 43';
const DAY = 24 * 60 * 60_000;

describe('password change in the settings (ticket 18, PR 3a)', () => {
  let db: TestDatabase;
  let pool: Pool;
  let smtp: FakeSmtp;
  let app: INestApplication;
  let originalHash: string;
  let ip = 0;

  const http = () => request(app.getHttpServer());
  /** A new client IP per call (trusted X-Forwarded-For): per-IP limits stay out of the way. */
  const nextIp = () => `198.51.100.${++ip % 250}`;
  const post = (path: string, cookie: string, body: object = {}) =>
    http()
      .post(`/api/auth${path}`)
      .set('Origin', TEST_ORIGIN)
      .set('Cookie', cookie)
      .set('X-Forwarded-For', nextIp())
      .send(body);
  const change = (cookie: string, body: object = {}) =>
    post('/password/change', cookie, {
      currentPassword: TEST_ADMIN.password,
      newPassword: NEW_PASSWORD,
      ...body,
    });
  const me = (cookie: string) => http().get('/api/auth/me').set('Cookie', cookie);
  const loginWith = (password: string) =>
    http()
      .post('/api/auth/login')
      .set('Origin', TEST_ORIGIN)
      .set('X-Forwarded-For', nextIp())
      .send({ email: TEST_ADMIN.email, password });
  const stageOf = (res: request.Response) => StageResponseSchema.parse(res.body).stage;
  const errorOf = (res: request.Response) => ApiErrorSchema.parse(res.body).error;
  const events = async (type: string) =>
    (
      await pool.query(
        'SELECT id, details FROM audit_logs WHERE event_type = $1 ORDER BY occurred_at, id',
        [type],
      )
    ).rows;
  const passwordHash = async (): Promise<string> =>
    (await pool.query('SELECT password_hash FROM users')).rows[0].password_hash;
  const sessionRows = async () =>
    (
      await pool.query(
        `SELECT created_at, expires_at, last_used_at, failed_rechecks, stage, login_method
           FROM sessions ORDER BY created_at`,
      )
    ).rows;

  /**
   * Sends the requests while another connection holds the lock of the user row, waits until all
   * of them wait for it, and lets them go on.
   */
  async function whileUserLocked(
    send: (() => PromiseLike<request.Response>)[],
  ): Promise<request.Response[]> {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT 1 FROM users FOR UPDATE');
      const responses = Promise.all(send.map((r) => Promise.resolve(r())));
      await vi.waitFor(
        async () => {
          const waiting = await pool.query(
            `SELECT 1 FROM pg_stat_activity
              WHERE datname = current_database() AND wait_event_type = 'Lock'`,
          );
          expect(waiting.rowCount).toBe(send.length);
        },
        { timeout: 10_000 },
      );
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
    smtp = await startFakeSmtp();
  });

  afterAll(async () => {
    await smtp?.close();
    await pool?.end();
    await db?.stop();
  });

  // A fresh app per test: the limits are in memory.
  beforeEach(async () => {
    app = await createTestApp(db.url, {
      env: {
        ...TEST_ADMIN_ENV,
        SMTP_HOST: '127.0.0.1',
        SMTP_PORT: String(smtp.port),
        MAIL_FROM: 'selfbook <no-reply@example.com>',
        SECURITY_ALERT_EMAIL: SECURITY_CONTACT,
        JOB_RETRY_DELAY_SECONDS: '1',
        JOB_POLL_SECONDS: '0.5',
      },
    });
    await vi.waitFor(() => expect(app.get(QueueService).isReady).toBe(true), { timeout: 20_000 });
    originalHash ??= await passwordHash();
    smtp.clear();
  });

  afterEach(async () => {
    await app?.close();
    await pool.query(`DELETE FROM sessions; DELETE FROM audit_logs; DELETE FROM pgboss.job;`);
    await pool.query('UPDATE users SET password_hash = $1', [originalHash]);
  });

  it('changes the password, gives the session a new id and revokes every other session', async () => {
    const cookie = await loginCookie(app);
    const other = await loginCookie(app);
    const unfinished = sessionCookieOf(await loginWith(TEST_ADMIN.password));
    const [before] = (await sessionRows()).filter((s) => s.stage === 'FULL');

    const res = await change(cookie);
    expect(res.status).toBe(200);
    expect(stageOf(res)).toBe('FULL');
    expect(res.headers['cache-control']).toBe('no-store');
    const renewed = sessionCookieOf(res);
    expect(renewed).not.toBe(cookie);

    expect((await me(cookie)).status).toBe(401);
    expect((await me(other)).status).toBe(401);
    expect((await me(unfinished)).status).toBe(401);
    expect(MeResponseSchema.parse((await me(renewed)).body)).toMatchObject({
      stage: 'FULL',
      email: TEST_ADMIN.email,
      loginMethod: 'PASSWORD_TOTP',
    });
    // One session is left; it is the renewed one and it keeps what the login gave it.
    const rows = await sessionRows();
    expect(rows).toHaveLength(1);
    expect(rows[0].stage).toBe('FULL');
    expect(rows[0].created_at).toEqual(before.created_at);
    expect(rows[0].expires_at).toEqual(before.expires_at);

    const old = await loginWith(TEST_ADMIN.password);
    expect(old.status).toBe(401);
    expect(errorOf(old).code).toBe('INVALID_CREDENTIALS');
    expect(stageOf(await loginWith(NEW_PASSWORD))).toBe('TOTP_VERIFY');

    const [changed] = await events('auth.password.changed');
    expect(changed.details).toEqual({ source: 'SETTINGS', revokedSessions: 2, alertQueued: true });
    expect(JSON.stringify(changed)).not.toContain(NEW_PASSWORD);
  });

  it('alerts the login address once, in the admin language, and records the delivery', async () => {
    const cookie = await loginCookie(app);
    expect((await change(cookie)).status).toBe(200);

    const mail = await smtp.waitFor((m) => m.subject?.startsWith(SUBJECT) ?? false, 30_000);
    const to = (Array.isArray(mail.to) ? mail.to : [mail.to]).flatMap((t) =>
      (t?.value ?? []).map((a) => a.address),
    );
    expect(to).toEqual([TEST_ADMIN.email]);
    expect(mail.text).not.toContain(NEW_PASSWORD);

    await vi.waitFor(
      async () => {
        const sent = await events('auth.security_alert.sent');
        expect(sent.map((r) => r.details)).toEqual([
          { kind: 'PASSWORD_CHANGED', recipient: 'LOGIN' },
        ]);
      },
      { timeout: 10_000 },
    );
  });

  // The password change must not extend the 30 days the login gave the session.
  it('keeps the absolute expiry: on day 29 the old id stops at once, the new one ends on day 30', async () => {
    const cookie = await loginCookie(app);
    await pool.query(
      `UPDATE sessions SET created_at = now() - interval '29 days',
                           last_used_at = now() - interval '1 day',
                           expires_at = now() - interval '29 days' + interval '30 days'`,
    );
    const [before] = await sessionRows();

    const res = await change(cookie);
    expect(res.status).toBe(200);
    const renewed = sessionCookieOf(res);

    expect((await me(cookie)).status).toBe(401);
    expect((await me(renewed)).status).toBe(200);
    const [after] = await sessionRows();
    expect(after.created_at).toEqual(before.created_at);
    expect(after.expires_at).toEqual(before.expires_at);
    const left = after.expires_at.getTime() - Date.now();
    expect(left).toBeGreaterThan(DAY - 60 * 60_000);
    expect(left).toBeLessThan(DAY + 60 * 60_000);
    // The idle time starts over with the new id.
    expect(Date.now() - after.last_used_at.getTime()).toBeLessThan(60_000);
  });

  it('drops a draft of a new authenticator: the renewed session cannot confirm it', async () => {
    const cookie = await loginCookie(app);
    const start = await post('/totp/replace/start', cookie, {
      currentPassword: TEST_ADMIN.password,
      code: nextTotpCode(app),
    });
    expect(start.status).toBe(200);
    const secret = new URL(
      TotpSetupStartResponseSchema.parse(start.body).otpauthUri,
    ).searchParams.get('secret')!;
    const secretBefore = (await pool.query('SELECT totp_secret_enc FROM users')).rows[0];

    const renewed = sessionCookieOf(await change(cookie));

    const confirm = await post('/totp/replace', renewed, { code: nextTotpCode(app, secret) });
    expect(confirm.status).toBe(409);
    expect(errorOf(confirm).code).toBe('DRAFT_EXPIRED');
    expect((await pool.query('SELECT totp_secret_enc FROM users')).rows[0]).toEqual(secretBefore);
    expect(await events('auth.totp.replaced')).toHaveLength(0);
    const [session] = (
      await pool.query(
        'SELECT totp_pending_secret_enc, totp_pending_started_at, stage FROM sessions',
      )
    ).rows;
    expect(session).toEqual({
      totp_pending_secret_enc: null,
      totp_pending_started_at: null,
      stage: 'FULL',
    });
  });

  it('refuses a wrong current password as a field error, counts it and changes nothing', async () => {
    const cookie = await loginCookie(app);

    const wrong = await change(cookie, { currentPassword: 'nope nope nope' });
    expect(wrong.status).toBe(400);
    expect(errorOf(wrong).fields).toEqual([{ path: 'currentPassword', message: 'WRONG_PASSWORD' }]);
    expect(await passwordHash()).toBe(originalHash);
    expect((await sessionRows())[0].failed_rechecks).toBe(1);
    const [rejected] = await events('auth.recheck.rejected');
    expect(rejected.details).toEqual({
      action: 'PASSWORD_CHANGE',
      wrong: ['PASSWORD'],
      failedRechecks: 1,
    });
    expect(await events('auth.password.changed')).toHaveLength(0);
    expect(smtp.messages.filter((m) => m.subject?.startsWith(SUBJECT))).toHaveLength(0);

    // The fifth wrong check in a row ends the session.
    for (let i = 0; i < 3; i++) {
      expect((await change(cookie, { currentPassword: 'nope nope nope' })).status).toBe(400);
    }
    const last = await change(cookie, { currentPassword: 'nope nope nope' });
    expect(last.status).toBe(401);
    expect((await me(cookie)).status).toBe(401);
    expect(await passwordHash()).toBe(originalHash);
  });

  it('refuses a new password that breaks the rules without counting a wrong re-check', async () => {
    const cookie = await loginCookie(app);
    const problem = async (newPassword: string) => {
      const res = await change(cookie, { newPassword });
      expect(res.status).toBe(400);
      return errorOf(res).fields;
    };

    expect(await problem('short')).toEqual([{ path: 'newPassword', message: 'TOO_SHORT' }]);
    expect(await problem('qwerty123456')).toEqual([{ path: 'newPassword', message: 'COMMON' }]);
    expect(await problem(TEST_ADMIN.email)).toEqual([
      { path: 'newPassword', message: 'CONTAINS_EMAIL' },
    ]);
    expect(await problem(TEST_ADMIN.password)).toEqual([
      { path: 'newPassword', message: 'SAME_AS_CURRENT' },
    ]);

    expect(await passwordHash()).toBe(originalHash);
    expect((await sessionRows())[0].failed_rechecks).toBe(0);
    expect(await events('auth.recheck.rejected')).toHaveLength(0);
    // The session is still the same one: the right password and a good new one work.
    expect((await change(cookie)).status).toBe(200);
  });

  // The order is: limits, current password, then the rules for the new one. An empty new password
  // is a rule (too short), so it must not be refused earlier than a wrong current password.
  it('answers an empty new password only after the current password was checked', async () => {
    const cookie = await loginCookie(app);

    const wrong = await change(cookie, { currentPassword: 'nope nope nope', newPassword: '' });
    expect(wrong.status).toBe(400);
    expect(errorOf(wrong).fields).toEqual([{ path: 'currentPassword', message: 'WRONG_PASSWORD' }]);
    expect((await sessionRows())[0].failed_rechecks).toBe(1);

    const empty = await change(cookie, { newPassword: '' });
    expect(empty.status).toBe(400);
    expect(errorOf(empty).fields).toEqual([{ path: 'newPassword', message: 'TOO_SHORT' }]);
    // The password was right: the count of wrong re-checks starts over.
    expect((await sessionRows())[0].failed_rechecks).toBe(0);
    expect(await passwordHash()).toBe(originalHash);
  });

  // Spec §2.2: up to 1024 code points as typed, for a new password and at login alike. A code
  // point outside the BMP is two UTF-16 units, which a plain string length would count twice.
  it('counts the input limit in code points, in the settings and at login', async () => {
    const cookie = await loginCookie(app);
    const emoji = (count: number) => '🙂'.repeat(count);

    // 1024 code points get past the request schema to the checks; 1025 do not.
    const within = await change(cookie, {
      currentPassword: 'nope nope nope',
      newPassword: emoji(1024),
    });
    expect(errorOf(within).fields).toEqual([
      { path: 'currentPassword', message: 'WRONG_PASSWORD' },
    ]);
    const over = await change(cookie, { newPassword: emoji(1025) });
    expect(over.status).toBe(400);
    expect(errorOf(over).fields).toEqual([{ path: 'newPassword', message: 'TOO_LONG' }]);
    // Refused by the schema: neither counted as a wrong re-check nor taken as a right one.
    expect((await sessionRows())[0].failed_rechecks).toBe(1);

    // At login 600 emoji (1200 UTF-16 units) are a wrong password, not a malformed request.
    const wrongLogin = await loginWith(emoji(600));
    expect(wrongLogin.status).toBe(401);
    expect(errorOf(wrongLogin).code).toBe('INVALID_CREDENTIALS');
    expect((await loginWith(emoji(1025))).status).toBe(400);
  });

  it('lets only one of two parallel changes from one session win, with one alert', async () => {
    const cookie = await loginCookie(app);
    const passwords = [NEW_PASSWORD, OTHER_PASSWORD];
    const responses = await whileUserLocked(
      passwords.map((newPassword) => () => change(cookie, { newPassword })),
    );

    expect(responses.map((r) => r.status).sort()).toEqual([200, 401]);
    const winner = passwords[responses.findIndex((r) => r.status === 200)]!;
    const loser = passwords.find((p) => p !== winner)!;
    expect(stageOf(await loginWith(winner))).toBe('TOTP_VERIFY');
    expect((await loginWith(loser)).status).toBe(401);
    expect(await events('auth.password.changed')).toHaveLength(1);
    expect(await sessionRows()).toHaveLength(2); // the renewed session and the login just made

    await smtp.waitFor((m) => m.subject?.startsWith(SUBJECT) ?? false, 30_000);
    await vi.waitFor(async () => expect(await events('auth.security_alert.sent')).toHaveLength(1), {
      timeout: 10_000,
    });
    expect(smtp.messages.filter((m) => m.subject?.startsWith(SUBJECT))).toHaveLength(1);
  });

  // Argon2 of the new password runs between the re-check and the lock: a password replaced in
  // that gap (by anything that does not revoke this session) must not be overwritten.
  it('refuses to overwrite a password that was replaced while the new one was being hashed', async () => {
    const cookie = await loginCookie(app);
    const passwords = app.get(PasswordService);
    const replaced = await passwords.hash(OTHER_PASSWORD);
    const realHash = passwords.hash.bind(passwords);
    vi.spyOn(passwords, 'hash').mockImplementationOnce(async (password) => {
      await pool.query('UPDATE users SET password_hash = $1', [replaced]);
      return realHash(password);
    });

    const res = await change(cookie);

    expect(res.status).toBe(401);
    expect(await passwordHash()).toBe(replaced);
    expect(await events('auth.password.changed')).toHaveLength(0);
    // Nothing was done to the session: it still works with its own id.
    expect((await me(cookie)).status).toBe(200);
    expect(smtp.messages.filter((m) => m.subject?.startsWith(SUBJECT))).toHaveLength(0);
  });

  it('is open to a full session only', async () => {
    const unfinished = sessionCookieOf(await loginWith(TEST_ADMIN.password));
    const res = await change(unfinished);
    expect(res.status).toBe(401);
    expect(errorOf(res).code).toBe('STAGE_REQUIRED');

    const anonymous = await http()
      .post('/api/auth/password/change')
      .set('Origin', TEST_ORIGIN)
      .set('X-Forwarded-For', nextIp())
      .send({ currentPassword: TEST_ADMIN.password, newPassword: NEW_PASSWORD });
    expect(anonymous.status).toBe(401);
    expect(await passwordHash()).toBe(originalHash);
  });

  it('rejects a body without both passwords', async () => {
    const cookie = await loginCookie(app);
    expect((await post('/password/change', cookie, { newPassword: NEW_PASSWORD })).status).toBe(
      400,
    );
    expect(
      (await post('/password/change', cookie, { currentPassword: TEST_ADMIN.password })).status,
    ).toBe(400);
    expect(await passwordHash()).toBe(originalHash);
  });
});
