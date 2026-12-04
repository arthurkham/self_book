import type { INestApplication } from '@nestjs/common';
import { StageResponseSchema } from '@selfbook/contracts';
import request from 'supertest';

import { totpCode } from '../../src/auth/totp';
import { TEST_ORIGIN, testClock } from './app';

/** Test-only TOTP secret (RFC 4648 Base32, 20 bytes). */
export const TEST_ADMIN_TOTP_SECRET = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';

export const TEST_ADMIN = { email: 'owner@example.com', password: 'correct horse battery staple' };

/** The admin is created with TOTP enabled (ADR-0004), so logins need password + code. */
export const TEST_ADMIN_ENV = {
  BOOTSTRAP_ADMIN_EMAIL: TEST_ADMIN.email,
  BOOTSTRAP_ADMIN_PASSWORD: TEST_ADMIN.password,
  APP_PROFILE: 'local',
  BOOTSTRAP_ADMIN_TOTP_SECRET: TEST_ADMIN_TOTP_SECRET,
};

/** Extracts the raw `sid=<token>` pair from a response's Set-Cookie header. */
export function sessionCookieOf(res: request.Response): string {
  const header = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
  const sid = header.find((c) => c.startsWith('sid=') && !c.startsWith('sid=;'));
  if (!sid) throw new Error('No sid cookie set');
  return sid.split(';')[0]!;
}

/**
 * A code the replay check accepts: moves the test clock to the next time step first, so every
 * call gets a code of a new step.
 */
export function nextTotpCode(app: INestApplication, secret = TEST_ADMIN_TOTP_SECRET): string {
  const clock = testClock(app);
  clock.advance(30_000);
  return totpCode(secret, clock.now());
}

/** Logs in with password + TOTP and returns the `sid=<token>` cookie of the `FULL` session. */
export async function loginCookie(
  app: INestApplication,
  email = TEST_ADMIN.email,
  password = TEST_ADMIN.password,
  secret = TEST_ADMIN_TOTP_SECRET,
): Promise<string> {
  const http = () => request(app.getHttpServer());
  const login = await http()
    .post('/api/auth/login')
    .set('Origin', TEST_ORIGIN)
    .send({ email, password });
  if (login.status !== 200) throw new Error(`Login failed with ${login.status}`);
  const stage = StageResponseSchema.parse(login.body).stage;
  if (stage !== 'TOTP_VERIFY') throw new Error(`Login needs stage ${stage} first`);
  const verify = await http()
    .post('/api/auth/totp/verify')
    .set('Origin', TEST_ORIGIN)
    .set('Cookie', sessionCookieOf(login))
    .send({ code: nextTotpCode(app, secret) });
  if (verify.status !== 200) throw new Error(`TOTP verification failed with ${verify.status}`);
  return sessionCookieOf(verify);
}
