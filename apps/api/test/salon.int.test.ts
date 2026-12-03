import type { INestApplication } from '@nestjs/common';
import { ApiErrorSchema, PublicSalonSchema, SalonSettingsSchema } from '@selfbook/contracts';
import { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { PasswordService } from '../src/auth/password.service';
import { SessionService } from '../src/auth/session.service';
import { createTestApp, TEST_ORIGIN } from './support/app';
import { loginCookie, TEST_ADMIN_ENV } from './support/auth';
import { migrateTestDatabase, startTestDatabase, type TestDatabase } from './support/database';

const ADMIN = { email: TEST_ADMIN_ENV.BOOTSTRAP_ADMIN_EMAIL };

const PROFILE = {
  name: 'Studio Anna',
  description: { pl: 'Manicure i pedicure w centrum Krakowa.', en: 'Nails in central Kraków.' },
  address: { street: 'ul. Floriańska 1', postalCode: '31-019', city: 'Kraków', country: 'pl' },
  phone: '500 600 700',
  email: 'hello@studio-anna.pl',
  links: { instagram: 'https://instagram.com/studio.anna' },
  privacyPolicy: { pl: 'Administratorem danych jest Studio Anna.' },
  landingLanguage: 'pl',
  adminLanguage: 'en',
  slotRules: { slotStepMin: 30, minLeadTimeMin: 60, horizonDays: 30, allowBufferPastClosing: true },
  antiSpam: { maxActiveFutureBookingsPerPhone: 3 },
};

describe('salon settings', () => {
  let db: TestDatabase;
  let pool: Pool;
  let app: INestApplication;
  let adminCookie: string;

  const http = () => request(app.getHttpServer());
  const put = (body: object, cookie = adminCookie) =>
    http()
      .put('/api/admin/salon-settings')
      .set('Origin', TEST_ORIGIN)
      .set('Cookie', cookie)
      .send(body);

  beforeAll(async () => {
    db = await startTestDatabase();
    await migrateTestDatabase(db.url);
    pool = new Pool({ connectionString: db.url });
    app = await createTestApp(db.url, { env: TEST_ADMIN_ENV });
    adminCookie = await loginCookie(app);
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
    await db?.stop();
  });

  it('serves defaults before anything is saved', async () => {
    const res = await http().get('/api/salon/public');
    expect(res.status).toBe(200);
    expect(PublicSalonSchema.parse(res.body)).toMatchObject({
      name: '',
      timezone: 'Europe/Warsaw',
      currency: 'PLN',
      landingLanguage: 'pl',
    });
  });

  it('saves the profile, normalized, and returns it to the admin', async () => {
    const res = await put(PROFILE);
    expect(res.status).toBe(200);
    const saved = SalonSettingsSchema.parse(res.body);
    expect(saved).toMatchObject({
      name: 'Studio Anna',
      phone: '+48500600700',
      address: { country: 'PL' },
      privacyPolicy: { pl: 'Administratorem danych jest Studio Anna.', en: '' },
      slotRules: { slotStepMin: 30 },
    });

    const get = await http().get('/api/admin/salon-settings').set('Cookie', adminCookie);
    expect(get.status).toBe(200);
    expect(get.body).toEqual(res.body);

    const row = await pool.query(
      'SELECT updated_by_user_id IS NOT NULL AS has_author FROM salon_settings',
    );
    expect(row.rows).toEqual([{ has_author: true }]);
  });

  it('public view shows the profile but no internal rules or limits', async () => {
    const res = await http().get('/api/salon/public');
    expect(res.body).toMatchObject({ name: 'Studio Anna', adminLanguage: 'en' });
    expect(res.body).not.toHaveProperty('slotRules');
    expect(res.body).not.toHaveProperty('antiSpam');
  });

  it('never changes timezone or currency through the API', async () => {
    const res = await put({ ...PROFILE, timezone: 'Europe/London', currency: 'EUR' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ timezone: 'Europe/Warsaw', currency: 'PLN' });
  });

  it('keeps manual timezone/currency changes made in the database', async () => {
    await pool.query(
      `UPDATE salon_settings SET data = data || '{"timezone":"Europe/Kyiv","currency":"UAH"}'::jsonb`,
    );
    const res = await put(PROFILE);
    expect(res.body).toMatchObject({ timezone: 'Europe/Kyiv', currency: 'UAH' });
    await pool.query(
      `UPDATE salon_settings SET data = data || '{"timezone":"Europe/Warsaw","currency":"PLN"}'::jsonb`,
    );
  });

  it('rejects invalid input with field paths', async () => {
    const res = await put({ ...PROFILE, name: '', phone: '12', links: { website: 'ftp://x' } });
    expect(res.status).toBe(400);
    const { error } = ApiErrorSchema.parse(res.body);
    expect(error.code).toBe('VALIDATION_ERROR');
    expect(error.fields?.map((f) => f.path).sort()).toEqual(['links.website', 'name', 'phone']);
  });

  it('requires a session and the permission', async () => {
    expect((await http().get('/api/admin/salon-settings')).status).toBe(401);
    expect((await put(PROFILE, 'sid=' + 'A'.repeat(43))).status).toBe(401);

    const hash = await app.get(PasswordService).hash('staff-password-123');
    const { rows } = await pool.query(
      `INSERT INTO users (email, password_hash) VALUES ('staff@example.com', $1) RETURNING id`,
      [hash],
    );
    // A FULL session of a user without the permission (login stages: auth tests).
    const { token } = await app.get(SessionService).create(rows[0].id, {}, 'FULL');
    const staff = `sid=${token}`;
    expect((await http().get('/api/admin/salon-settings').set('Cookie', staff)).status).toBe(403);
    expect((await put(PROFILE, staff)).status).toBe(403);
  });
});

describe('salon settings: public email (ticket 17)', () => {
  let db: TestDatabase;
  let app: INestApplication;
  let cookie: string;

  beforeAll(async () => {
    db = await startTestDatabase();
    await migrateTestDatabase(db.url);
    app = await createTestApp(db.url, { env: TEST_ADMIN_ENV });
    cookie = await loginCookie(app);
  });

  afterAll(async () => {
    await app?.close();
    await db?.stop();
  });

  const save = (email: string, notificationEmail = '') =>
    request(app.getHttpServer())
      .put('/api/admin/salon-settings')
      .set('Origin', TEST_ORIGIN)
      .set('Cookie', cookie)
      .send({
        ...PROFILE,
        email,
        notifications: { separateEmail: notificationEmail !== '', email: notificationEmail },
      });

  it('refuses the login email as the public contact email', async () => {
    const res = await save('OWNER@Example.com');
    expect(res.status).toBe(400);
    expect(ApiErrorSchema.parse(res.body).error).toMatchObject({
      code: 'VALIDATION_ERROR',
      fields: [{ path: 'email', message: 'LOGIN_EMAIL' }],
    });
  });

  it('allows the login email as the separate notification address', async () => {
    expect((await save('hello@studio-anna.pl', ADMIN.email)).status).toBe(200);
  });
});
