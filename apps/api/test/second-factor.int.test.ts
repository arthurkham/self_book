import { randomUUID } from 'node:crypto';

import type { INestApplication } from '@nestjs/common';
import {
  ApiErrorSchema,
  MeResponseSchema,
  RecoveryCodesResponseSchema,
  RecoveryCodesStatusResponseSchema,
  StageResponseSchema,
  TotpSetupStartResponseSchema,
} from '@selfbook/contracts';
import type { ParsedMail } from 'mailparser';
import { Pool } from 'pg';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { PasswordService } from '../src/auth/password.service';
import { generateSessionToken, hashSessionToken } from '../src/auth/session-token';
import { totpCode } from '../src/auth/totp';
import { QueueService } from '../src/queue/queue.service';
import { createTestApp, TEST_ORIGIN, testClock } from './support/app';
import {
  nextTotpCode,
  sessionCookieOf,
  TEST_ADMIN,
  TEST_ADMIN_ENV,
  TEST_ADMIN_TOTP_SECRET,
} from './support/auth';
import { migrateTestDatabase, startTestDatabase, type TestDatabase } from './support/database';
import { type FakeSmtp, startFakeSmtp } from './support/smtp';

const SECURITY_CONTACT = 'security@example.net';

/** A known set of codes (Crockford Base32), so a test can type them in other shapes. */
const CODES = [
  'ABCDE-01234',
  'FGHJK-56789',
  'MNPQR-STVWX',
  'YZ012-34567',
  '89ABC-DEFGH',
  'JKMNP-QRSTV',
  'WXYZ0-12345',
  '6789A-BCDEF',
];

const SUBJECTS = {
  RECOVERY_CODE_LOGIN: 'Logowanie do panelu kodem odzyskiwania',
  AUTHENTICATOR_REPLACED: 'Zmieniono aplikację uwierzytelniającą',
  RECOVERY_CODES_REISSUED: 'Wygenerowano nowe kody odzyskiwania',
};

describe('second factor (ticket 18, PR 2)', () => {
  let db: TestDatabase;
  let pool: Pool;
  let smtp: FakeSmtp;
  let app: INestApplication;
  let original: { totp_secret_enc: string; totp_enabled_at: Date };
  let ip = 0;

  const http = (target = app) => request(target.getHttpServer());
  /** A new client IP per call (trusted X-Forwarded-For): per-IP limits stay out of the way. */
  const nextIp = () => `203.0.113.${++ip % 250}`;
  const post = (path: string, cookie: string, body: object = {}, from = nextIp(), target = app) =>
    http(target)
      .post(`/api/auth${path}`)
      .set('Origin', TEST_ORIGIN)
      .set('Cookie', cookie)
      .set('X-Forwarded-For', from)
      .send(body);
  const me = (cookie: string) => http().get('/api/auth/me').set('Cookie', cookie);
  const fullMe = async (cookie: string) => MeResponseSchema.parse((await me(cookie)).body);
  const stageOf = (res: request.Response) => StageResponseSchema.parse(res.body).stage;
  const errorOf = (res: request.Response) => ApiErrorSchema.parse(res.body).error;
  const secretOf = (res: request.Response) =>
    new URL(TotpSetupStartResponseSchema.parse(res.body).otpauthUri).searchParams.get('secret')!;
  const events = async (type: string) =>
    (
      await pool.query(
        'SELECT id, details FROM audit_logs WHERE event_type = $1 ORDER BY occurred_at, id',
        [type],
      )
    ).rows;
  const addresses = (mail: ParsedMail) =>
    (Array.isArray(mail.to) ? mail.to : [mail.to]).flatMap((to) =>
      (to?.value ?? []).map((a) => a.address),
    );
  const mailAbout = (subject: string) =>
    smtp.waitFor((m) => m.subject?.startsWith(subject) ?? false, 30_000);
  /** Every address an email with this subject was accepted for (one message per recipient). */
  const sentTo = (subject: string) =>
    smtp.messages
      .filter((m) => m.subject?.startsWith(subject))
      .flatMap(addresses)
      .sort();
  const waitSentTo = (subject: string, expected: string[]) =>
    vi.waitFor(() => expect(sentTo(subject)).toEqual([...expected].sort()), { timeout: 30_000 });

  /** Password only: the cookie of a session at `TOTP_VERIFY`. */
  async function passwordStep(from = nextIp()): Promise<string> {
    const res = await post('/login', '', TEST_ADMIN, from);
    expect(stageOf(res)).toBe('TOTP_VERIFY');
    return sessionCookieOf(res);
  }

  /** Password + TOTP; returns the cookie of the new session (stage in the answer). */
  async function totpLogin(secret = TEST_ADMIN_TOTP_SECRET): Promise<request.Response> {
    const cookie = await passwordStep();
    return post('/totp/verify', cookie, { code: nextTotpCode(app, secret) });
  }

  /** Password + recovery code; the answer to the code. */
  async function codeLogin(code: string): Promise<request.Response> {
    return (await codeLoginSession(code)).res;
  }

  /**
   * Password + recovery code; the answer and the session's cookie: a new one when the login
   * finished, the same one when it waits at `RECOVERY_CODES`.
   */
  async function codeLoginSession(
    code: string,
  ): Promise<{ res: request.Response; cookie: string }> {
    const cookie = await passwordStep();
    const res = await post('/recovery-codes/use', cookie, { code });
    const finished = res.status === 200 && stageOf(res) === 'FULL';
    return { res, cookie: finished ? sessionCookieOf(res) : cookie };
  }

  /** Stores `CODES` as the admin's current set; `used` of them already used. */
  async function seedCodes({ confirmed = true, used = 0 } = {}): Promise<string> {
    const batchId = randomUUID();
    const passwords = app.get(PasswordService);
    const userId = (await pool.query('SELECT id FROM users')).rows[0].id;
    for (const [i, code] of CODES.entries()) {
      await pool.query(
        `INSERT INTO recovery_codes (user_id, batch_id, code_hash, used_at)
         VALUES ($1, $2, $3, CASE WHEN $4 THEN now() END)`,
        [userId, batchId, await passwords.hash(code.replace('-', '')), i < used],
      );
    }
    await pool.query(
      'UPDATE users SET recovery_codes_confirmed_batch_id = $1, recovery_codes_waived_at = NULL',
      [confirmed ? batchId : null],
    );
    return batchId;
  }

  /** At `RECOVERY_CODES`: generates a set and confirms it; the new `FULL` cookie and the codes. */
  async function saveNewSet(cookie: string): Promise<{ cookie: string; codes: string[] }> {
    const issued = RecoveryCodesResponseSchema.parse((await post('/recovery-codes', cookie)).body);
    const done = await post('/recovery-codes/confirm', cookie, { batchId: issued.batchId });
    expect(stageOf(done)).toBe('FULL');
    return { cookie: sessionCookieOf(done), codes: issued.codes };
  }

  /**
   * Sends the requests while another connection holds the lock of the user row, waits until all
   * of them wait for it, runs `whileWaiting` (the time the requests spend in the queue), and
   * lets them go on.
   */
  async function whileUserLocked(
    send: (() => PromiseLike<request.Response>)[],
    whileWaiting?: () => Promise<unknown>,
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
      await whileWaiting?.();
      await client.query('COMMIT');
      return await responses;
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
  }

  const appEnv = () => ({
    ...TEST_ADMIN_ENV,
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: String(smtp.port),
    MAIL_FROM: 'selfbook <no-reply@example.com>',
    SECURITY_ALERT_EMAIL: SECURITY_CONTACT,
    JOB_RETRY_DELAY_SECONDS: '1',
    JOB_POLL_SECONDS: '0.5',
  });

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
    app = await createTestApp(db.url, { env: appEnv() });
    await vi.waitFor(() => expect(app.get(QueueService).isReady).toBe(true), { timeout: 20_000 });
    original ??= (await pool.query('SELECT totp_secret_enc, totp_enabled_at FROM users')).rows[0];
    smtp.clear();
  });

  afterEach(async () => {
    await app?.close();
    await pool.query(
      `DELETE FROM sessions; DELETE FROM recovery_codes; DELETE FROM audit_logs;
       DELETE FROM pgboss.job;`,
    );
    // Back to the pre-configured admin: bootstrap secret, codes waived, nothing owed.
    await pool.query(
      `UPDATE users SET totp_secret_enc = $1, totp_enabled_at = $2,
              recovery_codes_confirmed_batch_id = NULL, recovery_codes_waived_at = now(),
              recovery_codes_renewal_required_at = NULL, recovery_codes_renewal_reason = NULL`,
      [original.totp_secret_enc, original.totp_enabled_at],
    );
  });

  describe('login with a recovery code', () => {
    it('opens the panel, uses the code up, revokes other sessions and alerts both addresses', async () => {
      const batchId = await seedCodes();
      const other = sessionCookieOf(await totpLogin());

      const res = await codeLogin('ABCDE-01234');
      expect(stageOf(res)).toBe('FULL');
      const cookie = sessionCookieOf(res);
      expect(await fullMe(cookie)).toEqual({
        stage: 'FULL',
        email: TEST_ADMIN.email,
        loginMethod: 'RECOVERY_CODE',
        recoveryCodesLeft: 7,
      });
      expect((await me(other)).status).toBe(401);

      // The same code again: refused.
      const again = await codeLogin('ABCDE-01234');
      expect(again.status).toBe(401);
      expect(errorOf(again).code).toBe('INVALID_CODE');

      const [used] = await events('auth.recovery_code.used');
      expect(used.details).toEqual({
        nextStage: 'FULL',
        codesLeft: 7,
        revokedSessions: 1,
        alertQueued: true,
      });
      expect(JSON.stringify(used)).not.toContain('ABCDE');
      const stored = await pool.query(
        'SELECT login_method, login_recovery_batch_id FROM sessions WHERE stage = $1',
        ['FULL'],
      );
      expect(stored.rows).toEqual([
        { login_method: 'RECOVERY_CODE', login_recovery_batch_id: batchId },
      ]);

      await waitSentTo(SUBJECTS.RECOVERY_CODE_LOGIN, [SECURITY_CONTACT, TEST_ADMIN.email]);
    });

    it('retries only the recipient SMTP refused: nobody gets the alert twice', async () => {
      await seedCodes();
      smtp.rejectAddress(SECURITY_CONTACT, 2);
      expect(stageOf(await codeLogin('ABCDE-01234'))).toBe('FULL');

      // The login address was served at once; the contact is retried until SMTP takes it.
      await waitSentTo(SUBJECTS.RECOVERY_CODE_LOGIN, [SECURITY_CONTACT, TEST_ADMIN.email]);
      expect(smtp.refused).toBe(2);
      // SMTP shows a mail before the worker records it: wait for both records.
      await vi.waitFor(
        async () => expect(await events('auth.security_alert.sent')).toHaveLength(2),
        { timeout: 10_000 },
      );
      const sent = await events('auth.security_alert.sent');
      expect(
        sent.map((r) => r.details).sort((a, b) => a.recipient.localeCompare(b.recipient)),
      ).toEqual([
        { kind: 'RECOVERY_CODE_LOGIN', recipient: 'LOGIN' },
        { kind: 'RECOVERY_CODE_LOGIN', recipient: 'SECURITY_CONTACT' },
      ]);
      expect(JSON.stringify(sent)).not.toContain(SECURITY_CONTACT);
    }, 60_000);

    it('ignores case and the hyphen and reads O as 0, I and L as 1', async () => {
      await seedCodes();
      expect(stageOf(await codeLogin('abcdeo1234'))).toBe('FULL');
      expect(stageOf(await codeLogin(' yzOl2 34567 '))).toBe('FULL'); // YZ012-34567
    });

    // Two API instances: the one-check-per-account limit is in memory and cannot see the other.
    // The winner revokes the other login, and the code is consumed once.
    it('lets only one of two parallel logins use the same code, even on two API instances', async () => {
      await seedCodes();
      const second = await createTestApp(db.url, { env: appEnv() });
      try {
        const [a, b] = [await passwordStep(), await passwordStep()];
        const responses = await whileUserLocked([
          () => post('/recovery-codes/use', a, { code: CODES[1]! }),
          () => post('/recovery-codes/use', b, { code: CODES[1]! }, nextIp(), second),
        ]);
        expect(responses.map((r) => r.status).sort()).toEqual([200, 401]);
        expect(await events('auth.recovery_code.used')).toHaveLength(1);
        const used = await pool.query(
          'SELECT count(*)::int AS n FROM recovery_codes WHERE used_at IS NOT NULL',
        );
        expect(used.rows[0].n).toBe(1);
      } finally {
        await second.close();
      }
    });

    it('closes the unfinished login after five wrong codes of either kind', async () => {
      await seedCodes();
      const cookie = await passwordStep();
      const wrongTotp = totpCode(TEST_ADMIN_TOTP_SECRET, testClock(app).now() + 10 * 60_000);
      for (let i = 0; i < 3; i++) {
        expect((await post('/totp/verify', cookie, { code: wrongTotp })).status).toBe(401);
      }
      expect(errorOf(await post('/recovery-codes/use', cookie, { code: 'ZZZZZ-ZZZZZ' })).code).toBe(
        'INVALID_CODE',
      );
      const fifth = await post('/recovery-codes/use', cookie, { code: 'ZZZZZ-ZZZZY' });
      expect(fifth.status).toBe(401);
      expect(fifth.headers['set-cookie']?.[0]).toMatch(/^sid=;/);
      expect((await me(cookie)).status).toBe(401);
      expect((await events('auth.recovery_code.rejected')).map((e) => e.details)).toEqual([
        { stage: 'TOTP_VERIFY', failedAttempts: 4 },
        { stage: 'TOTP_VERIFY', failedAttempts: 5 },
      ]);
      expect(await events('auth.login_session.closed')).toHaveLength(1);
    });

    it('refuses malformed input without counting it against the session', async () => {
      await seedCodes();
      const cookie = await passwordStep();
      const wrongShape = [
        '123456',
        'ABCDE-0123',
        'ABCDE-01234-X',
        'UUUUU-UUUUU',
        'ABCDE-0123!',
        '',
        '   ',
        'A'.repeat(65),
        `ABCDE-01234${' '.repeat(60)}`, // a valid code padded past the limit
        'A'.repeat(20_000),
      ];
      for (const code of wrongShape) {
        const res = await post('/recovery-codes/use', cookie, { code });
        expect(res.status).toBe(401);
        expect(errorOf(res).code).toBe('INVALID_CODE');
      }
      const failed = await pool.query('SELECT failed_attempts FROM sessions');
      expect(failed.rows).toEqual([{ failed_attempts: 0 }]);
      expect(stageOf(await post('/recovery-codes/use', cookie, { code: CODES[0]! }))).toBe('FULL');
    });

    it('counts every input of the wrong shape against the IP limit, empty and too long included', async () => {
      await seedCodes();
      const from = '198.51.100.78';
      for (const code of ['', '   ', 'A'.repeat(65), 'A'.repeat(20_000), 'not a code']) {
        const res = await post('/recovery-codes/use', await passwordStep(), { code }, from);
        expect(res.status).toBe(401);
        expect(errorOf(res).code).toBe('INVALID_CODE');
      }
      const limited = await post(
        '/recovery-codes/use',
        await passwordStep(),
        { code: CODES[0]! },
        from,
      );
      expect(limited.status).toBe(429);
    });

    it('allows five recovery attempts per IP, and TOTP from that IP keeps working', async () => {
      await seedCodes();
      const from = '198.51.100.77';
      for (let i = 0; i < 5; i++) {
        const cookie = await passwordStep();
        await post('/recovery-codes/use', cookie, { code: 'ZZZZZ-ZZZZZ' }, from);
      }
      const cookie = await passwordStep();
      const limited = await post('/recovery-codes/use', cookie, { code: CODES[0]! }, from);
      expect(limited.status).toBe(429);
      // Refused before any check: the code is still unused, the session not counted.
      expect((await pool.query('SELECT failed_attempts FROM sessions')).rows).toContainEqual({
        failed_attempts: 0,
      });
      const totp = await post('/totp/verify', cookie, { code: nextTotpCode(app) }, from);
      expect(stageOf(totp)).toBe('FULL');
      expect(stageOf(await codeLogin(CODES[0]!))).toBe('FULL');
    });

    it('counts recovery codes and TOTP codes against one limit per account', async () => {
      await seedCodes();
      const wrongTotp = totpCode(TEST_ADMIN_TOTP_SECRET, testClock(app).now() + 10 * 60_000);
      for (let i = 0; i < 4; i++) {
        const cookie = await passwordStep();
        for (let j = 0; j < 4; j++) await post('/totp/verify', cookie, { code: wrongTotp });
        await post('/recovery-codes/use', cookie, { code: 'ZZZZZ-ZZZZZ' });
      }
      // Twenty wrong codes in total: neither kind is checked any more.
      const cookie = await passwordStep();
      expect((await post('/recovery-codes/use', cookie, { code: CODES[0]! })).status).toBe(429);
      expect((await post('/totp/verify', cookie, { code: nextTotpCode(app) })).status).toBe(429);
    });

    it('stops at the codes step while the current set is not confirmed', async () => {
      const batchId = await seedCodes({ confirmed: false });
      const { res, cookie } = await codeLoginSession(CODES[2]!);
      expect(stageOf(res)).toBe('RECOVERY_CODES');
      const status = RecoveryCodesStatusResponseSchema.parse(
        (await http().get('/api/auth/recovery-codes/status').set('Cookie', cookie)).body,
      );
      expect(status).toEqual({ savedSet: { batchId, codesLeft: 7 }, renewal: null });

      // A login with TOTP may not confirm the saved set: it never saw the codes.
      const totp = await passwordStep();
      expect(stageOf(await post('/totp/verify', totp, { code: nextTotpCode(app) }))).toBe(
        'RECOVERY_CODES',
      );
      const totpStatus = await http().get('/api/auth/recovery-codes/status').set('Cookie', totp);
      expect(totpStatus.body.savedSet).toBeNull();
      const refused = await post('/recovery-codes/confirm', totp, { batchId, saved: true });
      expect(refused.status).toBe(409);
      expect(errorOf(refused).code).toBe('STALE_BATCH');

      const done = await post('/recovery-codes/confirm', cookie, { batchId, saved: true });
      expect(stageOf(done)).toBe('FULL');
      expect(await fullMe(sessionCookieOf(done))).toMatchObject({
        loginMethod: 'RECOVERY_CODE',
        recoveryCodesLeft: 7,
      });
      const [confirmed] = await events('auth.recovery_codes.confirmed');
      expect(confirmed.details).toEqual({ revokedSessions: 1, saved: true, renewal: null });
    });

    it('lets a session confirm only the set it was shown, never one it merely knows the id of', async () => {
      const saved = await seedCodes({ confirmed: false });
      const { cookie: codeCookie } = await codeLoginSession(CODES[2]!);

      // Without "saved", the current set is not enough: this session never issued it.
      const notShown = await post('/recovery-codes/confirm', codeCookie, { batchId: saved });
      expect(notShown.status).toBe(409);
      expect(errorOf(notShown).code).toBe('STALE_BATCH');

      // Two sessions at the step: the set one of them issued cannot be confirmed by the other.
      const totp = await passwordStep();
      await post('/totp/verify', totp, { code: nextTotpCode(app) });
      const issued = RecoveryCodesResponseSchema.parse((await post('/recovery-codes', totp)).body);
      const stored = await pool.query('SELECT issued_recovery_batch_id AS id FROM sessions');
      expect(stored.rows.map((r) => r.id).sort()).toEqual([issued.batchId, null].sort());
      const other = await post('/recovery-codes/confirm', codeCookie, { batchId: issued.batchId });
      expect(errorOf(other).code).toBe('STALE_BATCH');
      expect(
        stageOf(await post('/recovery-codes/confirm', totp, { batchId: issued.batchId })),
      ).toBe('FULL');
    });

    it('offers only a new set when the last code of an unconfirmed set was used', async () => {
      const batchId = await seedCodes({ confirmed: false, used: 7 });
      const { cookie } = await codeLoginSession(CODES[7]!);
      const status = await http().get('/api/auth/recovery-codes/status').set('Cookie', cookie);
      expect(status.body.savedSet).toBeNull();
      expect((await post('/recovery-codes/confirm', cookie, { batchId, saved: true })).status).toBe(
        409,
      );
      await saveNewSet(cookie);
    });
  });

  describe('replacing the authenticator', () => {
    it('asks only for the password after a recovery-code login, and ends the banner', async () => {
      await seedCodes();
      const cookie = sessionCookieOf(await codeLogin(CODES[0]!));

      const wrong = await post('/totp/replace/start', cookie, {
        currentPassword: 'nope nope nope',
      });
      expect(wrong.status).toBe(400);
      expect(errorOf(wrong).fields).toEqual([
        { path: 'currentPassword', message: 'WRONG_PASSWORD' },
      ]);

      const start = await post('/totp/replace/start', cookie, {
        currentPassword: TEST_ADMIN.password,
      });
      expect(start.status).toBe(200);
      expect(start.headers['cache-control']).toBe('no-store');
      const secret = secretOf(start);
      expect(secret).not.toBe(TEST_ADMIN_TOTP_SECRET);

      // Until the new one is confirmed, the old authenticator still logs in.
      const other = sessionCookieOf(await totpLogin());
      expect((await me(other)).status).toBe(200);

      const done = await post('/totp/replace', cookie, { code: nextTotpCode(app, secret) });
      expect(stageOf(done)).toBe('RECOVERY_CODES');
      expect((await me(other)).status).toBe(401);
      expect((await pool.query('SELECT count(*)::int AS n FROM recovery_codes')).rows[0].n).toBe(0);
      await waitSentTo(SUBJECTS.AUTHENTICATOR_REPLACED, [SECURITY_CONTACT, TEST_ADMIN.email]);
      expect((await events('auth.totp.replaced'))[0].details).toEqual({
        revokedSessions: 1,
        alertQueued: true,
      });

      // The old authenticator is gone, the old codes too.
      expect(
        (await post('/totp/verify', await passwordStep(), { code: nextTotpCode(app) })).status,
      ).toBe(401);
      expect((await codeLogin(CODES[1]!)).status).toBe(401);

      // A new set; the session now counts as a TOTP login: no banner, a code for the next change.
      const { cookie: full } = await saveNewSet(cookie);
      expect(await fullMe(full)).toMatchObject({
        loginMethod: 'PASSWORD_TOTP',
        recoveryCodesLeft: 8,
      });
      const next = await post('/totp/replace/start', full, {
        currentPassword: TEST_ADMIN.password,
      });
      expect(next.status).toBe(400);
      expect(errorOf(next).fields).toEqual([{ path: 'code', message: 'CODE_REQUIRED' }]);
      const ok = await post('/totp/replace/start', full, {
        currentPassword: TEST_ADMIN.password,
        code: nextTotpCode(app, secret),
      });
      expect(ok.status).toBe(200);
      // No alert for the confirmed set of a replacement: the replacement alerted already.
      expect((await events('auth.recovery_codes.confirmed'))[0].details).toEqual({
        revokedSessions: 0,
        saved: false,
        renewal: 'NEW_AUTHENTICATOR',
      });
    });

    it('asks a TOTP session for the password and a current code; one failure for both', async () => {
      const cookie = sessionCookieOf(await totpLogin());
      const wrongCode = totpCode(TEST_ADMIN_TOTP_SECRET, testClock(app).now() + 10 * 60_000);
      const res = await post('/totp/replace/start', cookie, {
        currentPassword: TEST_ADMIN.password,
        code: wrongCode,
      });
      expect(res.status).toBe(400);
      expect(errorOf(res).fields).toEqual([{ path: 'code', message: 'WRONG_CODE' }]);
      const both = await post('/totp/replace/start', cookie, {
        currentPassword: 'wrong wrong wrong',
        code: wrongCode,
      });
      expect(errorOf(both).fields?.map((f) => f.message)).toEqual(['WRONG_PASSWORD', 'WRONG_CODE']);
      expect((await events('auth.recheck.rejected')).map((e) => e.details)).toEqual([
        { action: 'TOTP_REPLACE_START', wrong: ['TOTP'], failedRechecks: 1 },
        { action: 'TOTP_REPLACE_START', wrong: ['PASSWORD', 'TOTP'], failedRechecks: 2 },
      ]);
    });

    it('refuses the code the login just used (a replay)', async () => {
      const cookie = sessionCookieOf(await totpLogin());
      const used = totpCode(TEST_ADMIN_TOTP_SECRET, testClock(app).now());
      const res = await post('/totp/replace/start', cookie, {
        currentPassword: TEST_ADMIN.password,
        code: used,
      });
      expect(errorOf(res).fields).toEqual([{ path: 'code', message: 'WRONG_CODE' }]);
    });

    it('keeps the old authenticator when the draft is left, and lets the draft expire', async () => {
      await seedCodes();
      const cookie = sessionCookieOf(await codeLogin(CODES[0]!));
      const secret = secretOf(
        await post('/totp/replace/start', cookie, { currentPassword: TEST_ADMIN.password }),
      );
      await pool.query(
        "UPDATE sessions SET totp_pending_started_at = now() - interval '16 minutes'",
      );
      const late = await post('/totp/replace', cookie, { code: nextTotpCode(app, secret) });
      expect(late.status).toBe(409);
      expect(errorOf(late).code).toBe('DRAFT_EXPIRED');
      expect(stageOf(await totpLogin())).toBe('FULL');
      expect(await events('auth.totp.replaced')).toHaveLength(0);
    });

    it('re-checks the age of the draft once the lock is held, not before waiting for it', async () => {
      await seedCodes();
      const cookie = sessionCookieOf(await codeLogin(CODES[0]!));
      const secret = secretOf(
        await post('/totp/replace/start', cookie, { currentPassword: TEST_ADMIN.password }),
      );
      // The draft is fresh when the request arrives and 16 minutes old when it gets the lock.
      const [late] = await whileUserLocked(
        [() => post('/totp/replace', cookie, { code: nextTotpCode(app, secret) })],
        () =>
          pool.query("UPDATE sessions SET totp_pending_started_at = now() - interval '16 minutes'"),
      );
      expect(late!.status).toBe(409);
      expect(errorOf(late!).code).toBe('DRAFT_EXPIRED');
      expect(await events('auth.totp.replaced')).toHaveLength(0);
      expect(stageOf(await totpLogin())).toBe('FULL'); // the old authenticator still works
    });

    it('returns to the codes step at the next login when the session is lost after activation', async () => {
      await seedCodes();
      const cookie = sessionCookieOf(await codeLogin(CODES[0]!));
      const secret = secretOf(
        await post('/totp/replace/start', cookie, { currentPassword: TEST_ADMIN.password }),
      );
      expect(
        stageOf(await post('/totp/replace', cookie, { code: nextTotpCode(app, secret) })),
      ).toBe('RECOVERY_CODES');
      await pool.query('DELETE FROM sessions');

      const again = await passwordStep();
      expect(stageOf(await post('/totp/verify', again, { code: nextTotpCode(app, secret) }))).toBe(
        'RECOVERY_CODES',
      );
      const status = await http().get('/api/auth/recovery-codes/status').set('Cookie', again);
      expect(status.body).toEqual({ savedSet: null, renewal: 'NEW_AUTHENTICATOR' });
      await saveNewSet(again);
    });
  });

  describe('re-issuing recovery codes', () => {
    it('owes a new set until one is confirmed, then alerts the login email only', async () => {
      const oldBatch = await seedCodes();
      const other = sessionCookieOf(await totpLogin());
      const cookie = sessionCookieOf(await totpLogin());

      const res = await post('/recovery-codes/reissue', cookie, { code: nextTotpCode(app) });
      expect(stageOf(res)).toBe('RECOVERY_CODES');
      expect((await me(other)).status).toBe(200); // other sessions stay
      expect(await events('auth.recovery_codes.reissue_started')).toHaveLength(1);

      // The old set cannot finish the re-issue, also not from a lost and repeated login.
      const stale = await post('/recovery-codes/confirm', cookie, { batchId: oldBatch });
      expect(errorOf(stale).code).toBe('STALE_BATCH');
      await pool.query("DELETE FROM sessions WHERE stage = 'RECOVERY_CODES'");
      const { res: viaCode, cookie: codeCookie } = await codeLoginSession(CODES[3]!);
      expect(stageOf(viaCode)).toBe('RECOVERY_CODES');
      const status = await http().get('/api/auth/recovery-codes/status').set('Cookie', codeCookie);
      expect(status.body).toEqual({ savedSet: null, renewal: 'REISSUE' });
      expect(
        (
          await post('/recovery-codes/confirm', codeCookie, {
            batchId: oldBatch,
            saved: true,
          })
        ).status,
      ).toBe(409);

      const { codes } = await saveNewSet(codeCookie);
      const [confirmed] = await events('auth.recovery_codes.confirmed');
      expect(confirmed.details).toEqual({
        revokedSessions: 0,
        saved: false,
        renewal: 'REISSUE',
        alertQueued: true,
      });
      const mail = await mailAbout(SUBJECTS.RECOVERY_CODES_REISSUED);
      expect(addresses(mail)).toEqual([TEST_ADMIN.email]);

      // Old codes are gone, new ones work; the next login goes straight to the panel.
      expect((await codeLogin(CODES[4]!)).status).toBe(401);
      expect(stageOf(await codeLogin(codes[0]!))).toBe('FULL');
      expect(stageOf(await totpLogin())).toBe('FULL');
    });

    it('records a login when the codes step ends one, not when a session returns from the settings', async () => {
      await seedCodes();
      const cookie = sessionCookieOf(await totpLogin());
      const logins = async () =>
        (await events('auth.login.succeeded')).map((r) => r.details.fromStage);
      expect(await logins()).toEqual(['TOTP_VERIFY']);

      await post('/recovery-codes/reissue', cookie, { code: nextTotpCode(app) });
      await saveNewSet(cookie);
      expect(await logins()).toEqual(['TOTP_VERIFY']); // still logged in: no second login
      expect(await events('auth.recovery_codes.confirmed')).toHaveLength(1);

      // A real login that has to pass the codes step is recorded at its end.
      await pool.query(
        `UPDATE users SET recovery_codes_confirmed_batch_id = NULL, recovery_codes_waived_at = NULL`,
      );
      const login = await passwordStep();
      await post('/totp/verify', login, { code: nextTotpCode(app) });
      await saveNewSet(login);
      expect(await logins()).toEqual(['TOTP_VERIFY', 'RECOVERY_CODES']);
    });

    it('marks the owed renewal and the new set when the user lock is taken, not when the request starts', async () => {
      await seedCodes();
      const cookie = sessionCookieOf(await totpLogin());
      let released = new Date(0);
      const markRelease = async () => {
        released = (await pool.query('SELECT clock_timestamp() AS t')).rows[0].t;
      };
      const [reissued] = await whileUserLocked(
        [() => post('/recovery-codes/reissue', cookie, { code: nextTotpCode(app) })],
        markRelease,
      );
      expect(stageOf(reissued!)).toBe('RECOVERY_CODES');
      const owed = (await pool.query('SELECT recovery_codes_renewal_required_at AS t FROM users'))
        .rows[0].t;
      expect(owed.getTime()).toBeGreaterThan(released.getTime());

      // A set issued while another change holds the lock stays newer than the renewal marked
      // before it, so the set just shown can be confirmed.
      const [issued] = await whileUserLocked([() => post('/recovery-codes', cookie)], markRelease);
      const set = RecoveryCodesResponseSchema.parse(issued!.body);
      const created = (await pool.query('SELECT min(created_at) AS t FROM recovery_codes')).rows[0]
        .t;
      expect(created.getTime()).toBeGreaterThan(released.getTime());
      expect(created.getTime()).toBeGreaterThan(owed.getTime());
      const done = await post('/recovery-codes/confirm', cookie, { batchId: set.batchId });
      expect(stageOf(done)).toBe('FULL');
    });

    it('confirms a set generated after the request even if the session that saw it is gone', async () => {
      await seedCodes();
      const cookie = sessionCookieOf(await totpLogin());
      await post('/recovery-codes/reissue', cookie, { code: nextTotpCode(app) });
      const issued = RecoveryCodesResponseSchema.parse(
        (await post('/recovery-codes', cookie)).body,
      );
      await pool.query('DELETE FROM sessions');
      // A code of the new set opens the step, and that set may be confirmed as saved.
      const { res, cookie: codeCookie } = await codeLoginSession(issued.codes[0]!);
      expect(stageOf(res)).toBe('RECOVERY_CODES');
      const done = await post('/recovery-codes/confirm', codeCookie, {
        batchId: issued.batchId,
        saved: true,
      });
      expect(stageOf(done)).toBe('FULL');
    });
  });

  describe('re-checks in an open session', () => {
    it('closes the session after five wrong re-checks in a row; a fully right one resets', async () => {
      const cookie = sessionCookieOf(await totpLogin());
      const wrong = () =>
        post('/recovery-codes/reissue', cookie, {
          code: totpCode(TEST_ADMIN_TOTP_SECRET, testClock(app).now() + 10 * 60_000),
        });
      for (let i = 0; i < 4; i++) expect((await wrong()).status).toBe(400);
      // Right password with a wrong code is still a failure: no reset.
      const half = await post('/totp/replace/start', cookie, {
        currentPassword: TEST_ADMIN.password,
        code: '000000',
      });
      expect(half.status).toBe(401);
      expect(half.headers['set-cookie']?.[0]).toMatch(/^sid=;/);
      expect((await me(cookie)).status).toBe(401);
      expect((await events('auth.sessions.revoked')).map((e) => e.details)).toEqual([
        { reason: 'WRONG_RECHECKS', revokedSessions: 1 },
      ]);

      // In a new session four wrong ones, a fully right one, and four more do not close it.
      const next = sessionCookieOf(await totpLogin());
      const wrongIn = () =>
        post('/recovery-codes/reissue', next, {
          code: totpCode(TEST_ADMIN_TOTP_SECRET, testClock(app).now() + 10 * 60_000),
        });
      for (let i = 0; i < 4; i++) await wrongIn();
      const right = await post('/totp/replace/start', next, {
        currentPassword: TEST_ADMIN.password,
        code: nextTotpCode(app),
      });
      expect(right.status).toBe(200);
      for (let i = 0; i < 4; i++) expect((await wrongIn()).status).toBe(400);
      expect((await me(next)).status).toBe(200);
    });

    it('allows ten wrong current passwords per account over all sessions', async () => {
      await seedCodes();
      for (let s = 0; s < 3; s++) {
        const cookie = sessionCookieOf(await codeLogin(CODES[s]!));
        for (let i = 0; i < (s < 2 ? 4 : 2); i++) {
          const res = await post('/totp/replace/start', cookie, { currentPassword: 'wrong wrong' });
          expect(res.status).toBe(400);
        }
      }
      const cookie = sessionCookieOf(await codeLogin(CODES[3]!));
      const limited = await post('/totp/replace/start', cookie, {
        currentPassword: TEST_ADMIN.password,
      });
      expect(limited.status).toBe(429);
      // A refused request is not a wrong re-check.
      expect((await pool.query('SELECT failed_rechecks FROM sessions')).rows).toEqual([
        { failed_rechecks: 0 },
      ]);
    });

    it('treats a session opened before the migration as a TOTP login', async () => {
      const token = generateSessionToken();
      const userId = (await pool.query('SELECT id FROM users')).rows[0].id;
      await pool.query(
        `INSERT INTO sessions (id_hash, user_id, stage, expires_at)
         VALUES ($1, $2, 'FULL', now() + interval '1 day')`,
        [hashSessionToken(token), userId],
      );
      const cookie = `sid=${token}`;
      expect(await fullMe(cookie)).toMatchObject({ loginMethod: 'PASSWORD_TOTP' });
      const res = await post('/totp/replace/start', cookie, {
        currentPassword: TEST_ADMIN.password,
      });
      expect(errorOf(res).fields).toEqual([{ path: 'code', message: 'CODE_REQUIRED' }]);
    });
  });
});
