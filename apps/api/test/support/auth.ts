import type { INestApplication } from '@nestjs/common';
import request from 'supertest';

import { TEST_ORIGIN } from './app';

export const TEST_ADMIN = { email: 'owner@example.com', password: 'correct horse battery staple' };
export const TEST_ADMIN_ENV = {
  BOOTSTRAP_ADMIN_EMAIL: TEST_ADMIN.email,
  BOOTSTRAP_ADMIN_PASSWORD: TEST_ADMIN.password,
};

/** Logs in and returns the `sid=<token>` cookie pair. */
export async function loginCookie(
  app: INestApplication,
  email = TEST_ADMIN.email,
  password = TEST_ADMIN.password,
): Promise<string> {
  const res = await request(app.getHttpServer())
    .post('/api/auth/login')
    .set('Origin', TEST_ORIGIN)
    .send({ email, password });
  if (res.status !== 200) throw new Error(`Login failed with ${res.status}`);
  const sid = ([] as string[])
    .concat(res.headers['set-cookie'] ?? [])
    .find((c) => c.startsWith('sid='));
  return sid!.split(';')[0]!;
}
