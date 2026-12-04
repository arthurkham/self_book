import { type INestApplication, Logger } from '@nestjs/common';
import { ApiErrorSchema, StageResponseSchema } from '@selfbook/contracts';
import { sql } from 'drizzle-orm';
import { Pool } from 'pg';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { totpCode } from '../src/auth/totp';
import { CLEANUP_CRON, CLEANUP_QUEUE, CleanupService } from '../src/maintenance/cleanup.service';
import {
  SECURITY_ALERT_QUEUE,
  SECURITY_ALERT_RETRY_LIMIT,
  SecurityAlertNotificationsService,
} from '../src/notifications/security-alert-notifications.service';
import { QueueService } from '../src/queue/queue.service';
import { createTestApp, TEST_ORIGIN, testClock } from './support/app';
import {
  loginCookie,
  sessionCookieOf,
  TEST_ADMIN,
  TEST_ADMIN_ENV,
  TEST_ADMIN_TOTP_SECRET,
} from './support/auth';
import { migrateTestDatabase, startTestDatabase, type TestDatabase } from './support/database';
import { type FakeSmtp, recipient, startFakeSmtp } from './support/smtp';

const ALERT_SUBJECT = 'Przerwano próbę logowania do panelu';

describe('security foundation (ticket 18)', () => {
  let db: TestDatabase;
  let pool: Pool;
  let smtp: FakeSmtp;
  let app: INestApplication;
  let adminId: string;
  let ip = 0;

  const http = () => request(app.getHttpServer());
  /** A new client IP per call (trusted X-Forwarded-For): per-IP limits stay out of the way. */
  const nextIp = () => `192.0.2.${++ip}`;
  const post = (path: string, cookie = '', body: object = {}) =>
    http()
      .post(`/api/auth${path}`)
      .set('Origin', TEST_ORIGIN)
      .set('Cookie', cookie)
      .set('User-Agent', 'test-browser')
      .set('X-Forwarded-For', nextIp())
      .send(body);
  const login = (email = TEST_ADMIN.email, password = TEST_ADMIN.password) =>
    post('/login', '', { email, password });
  const me = (cookie: string) => http().get('/api/auth/me').set('Cookie', cookie);
  const events = async (type?: string) =>
    (
      await pool.query(
        `SELECT id, event_type, user_id, target_type, host(ip) AS ip, user_agent, details
           FROM audit_logs WHERE $1::text IS NULL OR event_type = $1 ORDER BY occurred_at, id`,
        [type ?? null],
      )
    ).rows;
  const alerts = () => smtp.messages.filter((m) => m.subject?.startsWith(ALERT_SUBJECT));
  const alertJobs = async () =>
    (
      await pool.query('SELECT state, output::text AS output FROM pgboss.job WHERE name = $1', [
        SECURITY_ALERT_QUEUE,
      ])
    ).rows;
  /** Waits until `n` alert jobs exist and all of them are done. */
  const alertJobsDone = (n: number) =>
    vi.waitFor(
      async () => {
        expect((await alertJobs()).map((j) => j.state)).toEqual(Array(n).fill('completed'));
      },
      { timeout: 40_000, interval: 250 },
    );

  /** Logs in with the password and sends five wrong codes; returns the answer to the fifth. */
  async function closeLogin(): Promise<request.Response> {
    const cookie = sessionCookieOf(await login());
    const wrong = totpCode(TEST_ADMIN_TOTP_SECRET, testClock(app).now() + 10 * 60_000);
    let res!: request.Response;
    for (let i = 0; i < 5; i++) res = await post('/totp/verify', cookie, { code: wrong });
    expect((await me(cookie)).status).toBe(401);
    return res;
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

  // A fresh app per test: the TOTP limits are in memory.
  beforeEach(async () => {
    app = await createTestApp(db.url, {
      env: {
        ...TEST_ADMIN_ENV,
        SMTP_HOST: '127.0.0.1',
        SMTP_PORT: String(smtp.port),
        MAIL_FROM: 'selfbook <no-reply@example.com>',
        JOB_RETRY_DELAY_SECONDS: '1',
        JOB_POLL_SECONDS: '0.5',
      },
    });
    await vi.waitFor(() => expect(app.get(QueueService).isReady).toBe(true), { timeout: 20_000 });
    adminId = (await pool.query('SELECT id FROM users')).rows[0].id;
    smtp.clear();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await app?.close();
    await pool.query('DELETE FROM sessions; DELETE FROM audit_logs; DELETE FROM pgboss.job;');
  });

  describe('audit of logins', () => {
    it('records a refused password with the account only when the email is known', async () => {
      await login(TEST_ADMIN.email, 'wrong password');
      await login('nobody@example.com', 'wrong password');
      const rows = await events('auth.login.password_rejected');
      expect(rows.map((r) => r.user_id)).toEqual([adminId, null]);
      expect(rows[0]).toMatchObject({ user_agent: 'test-browser', details: {} });
      expect(rows[0].ip).toMatch(/^192\.0\.2\./);
      expect(JSON.stringify(rows)).not.toContain('@example.com');
      expect(JSON.stringify(rows)).not.toContain('wrong password');
    });

    it('records the password, a wrong code and the finished login', async () => {
      const cookie = sessionCookieOf(await login());
      const wrong = totpCode(TEST_ADMIN_TOTP_SECRET, testClock(app).now() + 10 * 60_000);
      await post('/totp/verify', cookie, { code: wrong });
      await loginCookie(app);

      const rows = await events();
      expect(rows.map((r) => [r.event_type, r.details])).toEqual([
        ['auth.login.password_accepted', { stage: 'TOTP_VERIFY' }],
        ['auth.totp.rejected', { stage: 'TOTP_VERIFY', failedAttempts: 1 }],
        ['auth.login.password_accepted', { stage: 'TOTP_VERIFY' }],
        ['auth.login.succeeded', { fromStage: 'TOTP_VERIFY', loginMethod: 'PASSWORD_TOTP' }],
      ]);
    });

    it('still refuses a wrong password when the event cannot be written', async () => {
      await pool.query('ALTER TABLE audit_logs RENAME TO audit_logs_away');
      try {
        const res = await login(TEST_ADMIN.email, 'wrong password');
        expect(res.status).toBe(401);
        expect(ApiErrorSchema.parse(res.body).error.code).toBe('INVALID_CREDENTIALS');
      } finally {
        await pool.query('ALTER TABLE audit_logs_away RENAME TO audit_logs');
      }
    });

    it('stores at most 512 characters of the User-Agent', async () => {
      await http()
        .post('/api/auth/login')
        .set('Origin', TEST_ORIGIN)
        .set('User-Agent', 'x'.repeat(2_000))
        .set('X-Forwarded-For', nextIp())
        .send({ email: TEST_ADMIN.email, password: 'wrong password' });
      expect((await events())[0].user_agent).toHaveLength(512);
    });
  });

  describe('a login closed after five wrong codes', () => {
    it('is recorded and emailed to the account owner', async () => {
      const fifth = await closeLogin();
      expect(fifth.status).toBe(401);

      const [closed] = await events('auth.login_session.closed');
      expect(closed).toMatchObject({
        user_id: adminId,
        details: { reason: 'WRONG_CODES', alertQueued: true },
      });
      expect(await events('auth.totp.rejected')).toHaveLength(5);
      const mail = await smtp.waitFor((m) => m.subject?.startsWith(ALERT_SUBJECT) ?? false);
      expect(recipient(mail)).toBe(TEST_ADMIN.email);
      expect(mail.text).toContain('http://localhost:8080/admin/settings/security');
    });

    it('sends one email in 15 minutes and records every closed login', async () => {
      await closeLogin();
      await closeLogin();
      await alertJobsDone(2);
      expect(alerts()).toHaveLength(1);
      expect(await events('auth.login_session.closed')).toHaveLength(2);
      expect((await events('auth.security_alert.sent')).map((r) => r.details)).toEqual([
        { kind: 'LOGIN_SESSION_CLOSED', recipient: 'LOGIN' },
      ]);

      // Counted from the last email sent.
      await pool.query(
        `UPDATE audit_logs SET occurred_at = occurred_at - interval '16 minutes'
          WHERE event_type = 'auth.security_alert.sent'`,
      );
      await closeLogin();
      await alertJobsDone(3);
      expect(alerts()).toHaveLength(2);
    });

    it('sends one email when the mail server comes back to several waiting alerts', async () => {
      smtp.failNext(1_000);
      await closeLogin();
      await closeLogin();
      await vi.waitFor(() => expect(smtp.refused).toBeGreaterThanOrEqual(2), { timeout: 20_000 });
      expect(await events('auth.security_alert.sent')).toHaveLength(0);

      smtp.failNext(0);
      await alertJobsDone(2);
      expect(alerts()).toHaveLength(1);
      expect(await events('auth.security_alert.sent')).toHaveLength(1);
    }, 60_000);

    it('keeps the address of a rejected recipient out of the queue and the log', async () => {
      const error = vi.spyOn(Logger.prototype, 'error');
      smtp.rejectNextRecipient(1_000);
      await closeLogin();
      const [closed] = await events('auth.login_session.closed');

      await vi.waitFor(
        async () => {
          const [job] = await alertJobs();
          expect(job?.output).toContain(closed.id);
        },
        { timeout: 20_000 },
      );
      expect((await alertJobs())[0].output).not.toContain(TEST_ADMIN.email);
      const logged = error.mock.calls.join('\n');
      expect(logged).toContain('SMTP 450');
      expect(logged).not.toContain(TEST_ADMIN.email);
      smtp.rejectNextRecipient(0);
    });

    it('still closes the login when the alert cannot be queued', async () => {
      // A real database error inside the transaction: only a savepoint keeps it usable.
      vi.spyOn(app.get(QueueService), 'publishInTransaction').mockImplementation(async (tx) => {
        await tx.execute(sql`SELECT * FROM no_such_table`);
        return true;
      });
      const error = vi.spyOn(Logger.prototype, 'error');

      const fifth = await closeLogin();
      expect(ApiErrorSchema.parse(fifth.body).error.code).toBe('UNAUTHENTICATED');
      const [closed] = await events('auth.login_session.closed');
      expect(closed.details.alertQueued).toBe(false);
      expect(error.mock.calls.join('\n')).toContain(closed.id);
    });

    it('retries the email for about a day', async () => {
      smtp.failNext(2);
      await closeLogin();
      await smtp.waitFor((m) => m.subject?.startsWith(ALERT_SUBJECT) ?? false, 20_000);
      expect(smtp.refused).toBe(2);
      const { rows } = await pool.query(
        'SELECT retry_limit, retry_backoff, retry_delay_max FROM pgboss.queue WHERE name = $1',
        [SECURITY_ALERT_QUEUE],
      );
      expect(rows[0]).toEqual({
        retry_limit: SECURITY_ALERT_RETRY_LIMIT,
        retry_backoff: true,
        retry_delay_max: 120,
      });
    });

    it('logs the event id when the last attempt fails', async () => {
      const error = vi.spyOn(Logger.prototype, 'error');
      smtp.failNext(1);
      const eventId = '7f1c1a52-2c3e-4a53-9a59-0d9a0f5f2f11';
      await expect(
        app.get(SecurityAlertNotificationsService).deliver({
          data: {
            eventId,
            kind: 'LOGIN_SESSION_CLOSED',
            userId: adminId,
            occurredAt: new Date().toISOString(),
          },
          retryCount: SECURITY_ALERT_RETRY_LIMIT,
          retryLimit: SECURITY_ALERT_RETRY_LIMIT,
        }),
      ).rejects.toThrow(`Security alert not delivered (event ${eventId})`);
      expect(error.mock.calls.join('\n')).toContain(`giving up (event ${eventId})`);
    });
  });

  describe('revoking sessions', () => {
    it('logs out everywhere, the current and unfinished sessions included', async () => {
      const current = await loginCookie(app);
      const other = await loginCookie(app);
      const unfinished = sessionCookieOf(await login());

      // Only a finished login may do it.
      const refused = await post('/logout-all', unfinished);
      expect(ApiErrorSchema.parse(refused.body).error.code).toBe('STAGE_REQUIRED');

      const res = await post('/logout-all', current);
      expect(res.status).toBe(204);
      expect(([] as string[]).concat(res.headers['set-cookie'] ?? []).join()).toMatch(/sid=;/);
      for (const cookie of [current, other, unfinished]) {
        expect((await me(cookie)).status).toBe(401);
      }
      expect((await events('auth.sessions.revoked')).map((r) => r.details)).toEqual([
        { reason: 'LOGOUT_ALL', revokedSessions: 3 },
      ]);
    });

    it('refuses a request from another origin', async () => {
      const cookie = await loginCookie(app);
      const res = await http().post('/api/auth/logout-all').set('Cookie', cookie);
      expect(res.status).toBe(403);
      expect((await me(cookie)).status).toBe(200);
    });

    it('runs once when two sessions ask at the same time', async () => {
      const cookies = [await loginCookie(app), await loginCookie(app)];
      const results = await Promise.all(cookies.map((cookie) => post('/logout-all', cookie)));
      expect(results.map((r) => r.status).sort()).toEqual([204, 401]);
      expect(await events('auth.sessions.revoked')).toHaveLength(1);
    });

    it('records a logout once; logging out without a session records nothing', async () => {
      const cookie = await loginCookie(app);
      expect((await post('/logout', cookie)).status).toBe(204);
      expect((await post('/logout', cookie)).status).toBe(204);
      expect((await post('/logout')).status).toBe(204);
      expect((await events('auth.sessions.revoked')).map((r) => r.details)).toEqual([
        { reason: 'LOGOUT', revokedSessions: 1 },
      ]);
    });

    it('keeps a finished login working while another one waits for its code', async () => {
      const res = await login();
      expect(StageResponseSchema.parse(res.body).stage).toBe('TOTP_VERIFY');
      expect((await me(await loginCookie(app))).status).toBe(200);
    });
  });

  describe('cleanup', () => {
    /** A session row with times relative to now, in minutes. */
    const addSession = (n: number, expiresIn: number, usedAgo = 0, draft: string | null = null) =>
      pool.query(
        `INSERT INTO sessions (id_hash, user_id, stage, created_at, last_used_at, expires_at,
                               ip, totp_pending_secret_enc, totp_pending_started_at)
         VALUES ($1, $2, 'FULL', now() - interval '60 days', now() - make_interval(mins => $3),
                 now() + make_interval(mins => $4), '192.0.2.1', $5,
                 CASE WHEN $5::text IS NULL THEN NULL ELSE now() END)`,
        [n.toString(16).padStart(64, '0'), adminId, usedAgo, expiresIn, draft],
      );
    const addEvent = (daysAgo: number) =>
      pool.query(
        `INSERT INTO audit_logs (event_type, occurred_at)
         VALUES ('auth.login.password_rejected', now() - make_interval(days => $1))`,
        [daysAgo],
      );
    const left = async () => ({
      sessions: (await pool.query('SELECT count(*)::int AS n FROM sessions')).rows[0].n,
      events: (await pool.query('SELECT count(*)::int AS n FROM audit_logs')).rows[0].n,
    });

    it('deletes expired and idle sessions and events older than 90 days', async () => {
      await addSession(1, -1, 0, 'v1:draft');
      await addSession(2, 60 * 24, 60 * 24 * 7 + 1); // idle for over 7 days
      await addSession(3, 60 * 24, 60 * 24 * 6);
      await addEvent(91);
      await addEvent(89);

      expect(await app.get(CleanupService).run()).toEqual({ sessions: 2, auditEvents: 1 });
      expect(await left()).toEqual({ sessions: 1, events: 1 });
    });

    it('works in a bounded number of batches, each kind on its own', async () => {
      for (let i = 1; i <= 5; i++) await addSession(i, -1);
      await addEvent(100);
      const result = await app.get(CleanupService).run(new Date(), { batchSize: 2, maxBatches: 2 });
      expect(result).toEqual({ sessions: 4, auditEvents: 1 });
      expect(await left()).toEqual({ sessions: 1, events: 0 });
    });

    it('is scheduled every hour', async () => {
      const { rows } = await pool.query('SELECT cron FROM pgboss.schedule WHERE name = $1', [
        CLEANUP_QUEUE,
      ]);
      expect(rows).toEqual([{ cron: CLEANUP_CRON }]);
    });
  });
});
