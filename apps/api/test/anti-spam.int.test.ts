import type { INestApplication } from '@nestjs/common';
import { type CreateBookingRequestInput, ServiceSchema } from '@selfbook/contracts';
import { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { addDays, localToday, localToEpoch } from '../src/booking/slots';
import { createTestApp, TEST_ORIGIN } from './support/app';
import { loginCookie, TEST_ADMIN_ENV } from './support/auth';
import { migrateTestDatabase, startTestDatabase, type TestDatabase } from './support/database';

const TZ = 'Europe/Warsaw';
const ALL_WEEK = {
  days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
    weekday,
    isWorking: true,
    start: '09:00',
    end: '17:00',
  })),
};
const PHONE = '+48500600700';

describe('booking anti-spam', () => {
  let db: TestDatabase;
  let pool: Pool;
  let app: INestApplication;
  let serviceId: string;
  let ipCounter = 0;
  let clientIp = '198.51.100.0';

  const http = () => request(app.getHttpServer());
  const date = (offset: number) => addDays(localToday(Date.now(), TZ), offset);
  const at = (d: string, time: string) => new Date(localToEpoch(d, time, TZ)).toISOString();
  const book = (overrides: Partial<CreateBookingRequestInput> & { startsAt: string }) =>
    http()
      .post('/api/booking')
      .set('Origin', TEST_ORIGIN)
      .set('X-Forwarded-For', clientIp)
      .send({
        serviceId,
        name: 'Anna Nowak',
        phone: PHONE,
        privacyAccepted: true,
        privacyPolicyVersion: 'a1b2c3d4e5f6',
        ...overrides,
      });
  const count = async (table: string) =>
    (await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`)).rows[0]!.n;
  const setPhoneLimit = (limit: number) =>
    pool.query(
      `INSERT INTO salon_settings (id, data) VALUES (1, $1)
       ON CONFLICT (id) DO UPDATE SET data = excluded.data`,
      [{ antiSpam: { maxActiveFutureBookingsPerPhone: limit } }],
    );
  const expectNotAllowed = (res: request.Response) => {
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('BOOKING_NOT_ALLOWED');
  };

  beforeAll(async () => {
    db = await startTestDatabase();
    await migrateTestDatabase(db.url);
    pool = new Pool({ connectionString: db.url });
    app = await createTestApp(db.url, { env: TEST_ADMIN_ENV });
    const cookie = await loginCookie(app);
    const admin = (method: 'post' | 'put', path: string, body: object) =>
      http()[method](`/api${path}`).set('Origin', TEST_ORIGIN).set('Cookie', cookie).send(body);
    await admin('put', '/admin/schedule/working-hours', ALL_WEEK).expect(200);
    const res = await admin('post', '/admin/services', {
      name: { pl: 'Manicure' },
      durationMin: 30,
      bufferAfterMin: 0,
      priceType: 'FIXED',
      priceMinor: 10000,
    }).expect(201);
    serviceId = ServiceSchema.parse(res.body).id;
  });

  beforeEach(async () => {
    clientIp = `198.51.100.${++ipCounter}`;
    await pool.query('DELETE FROM booking_rejections; DELETE FROM bookings; DELETE FROM clients;');
    await setPhoneLimit(2);
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
    await db?.stop();
  });

  describe('honeypot', () => {
    it('refuses a filled-in honeypot neutrally and stores nothing', async () => {
      expectNotAllowed(await book({ startsAt: at(date(3), '09:00'), website: 'http://spam' }));
      expect(await count('bookings')).toBe(0);
      expect(await count('clients')).toBe(0);
      expect(await count('booking_rejections')).toBe(0);
    });

    it('accepts an empty honeypot', async () => {
      await book({ startsAt: at(date(3), '09:00'), website: '' }).expect(201);
    });
  });

  describe('blocked client', () => {
    it('refuses neutrally, keeps the client unchanged and records the rejection', async () => {
      await pool.query(
        `INSERT INTO clients (phone, name, email, is_blocked, blocked_at, blocked_reason)
         VALUES ($1, 'Old Name', 'old@example.com', true, now(), 'Spam')`,
        [PHONE],
      );
      const startsAt = at(date(3), '10:00');
      expectNotAllowed(await book({ startsAt, name: 'New Name', email: 'new@example.com' }));

      expect(await count('bookings')).toBe(0);
      const client = await pool.query('SELECT name, email FROM clients');
      expect(client.rows).toEqual([{ name: 'Old Name', email: 'old@example.com' }]);
      const rejections = await pool.query(
        `SELECT r.reason, r.service_id, r.requested_starts_at, c.phone
           FROM booking_rejections r JOIN clients c ON c.id = r.client_id`,
      );
      expect(rejections.rows).toEqual([
        {
          reason: 'BLOCKED',
          service_id: serviceId,
          requested_starts_at: new Date(startsAt),
          phone: PHONE,
        },
      ]);
    });
  });

  describe('active future bookings per phone', () => {
    it('refuses the booking over the salon limit and records the rejection', async () => {
      await book({ startsAt: at(date(3), '09:00') }).expect(201);
      await book({ startsAt: at(date(4), '09:00'), phone: '500 600 700' }).expect(201);
      expectNotAllowed(await book({ startsAt: at(date(5), '09:00') }));
      expect(await count('bookings')).toBe(2);
      const { rows } = await pool.query('SELECT reason FROM booking_rejections');
      expect(rows).toEqual([{ reason: 'PHONE_LIMIT' }]);
    });

    it('reads the limit from the salon settings', async () => {
      await setPhoneLimit(1);
      await book({ startsAt: at(date(3), '09:00') }).expect(201);
      expectNotAllowed(await book({ startsAt: at(date(4), '09:00') }));
    });

    it('does not count cancelled, no-show or past bookings', async () => {
      await book({ startsAt: at(date(3), '09:00') }).expect(201);
      await book({ startsAt: at(date(4), '09:00') }).expect(201);
      await pool.query(
        `UPDATE bookings SET status = 'CANCELLED', cancelled_at = now()
          WHERE starts_at = $1`,
        [at(date(3), '09:00')],
      );
      await book({ startsAt: at(date(5), '09:00') }).expect(201);
      await pool.query(`UPDATE bookings SET status = 'NO_SHOW' WHERE starts_at = $1`, [
        at(date(4), '09:00'),
      ]);
      // Moved into the past: no longer "future".
      await pool.query(
        `UPDATE bookings SET starts_at = starts_at - interval '30 days',
                ends_at = ends_at - interval '30 days', blocked_until = blocked_until - interval '30 days'
          WHERE starts_at = $1`,
        [at(date(5), '09:00')],
      );
      clientIp = '198.51.100.240'; // stay under the per-IP limit of 5 bookings
      await book({ startsAt: at(date(6), '09:00') }).expect(201);
      await book({ startsAt: at(date(7), '09:00') }).expect(201);
      expectNotAllowed(await book({ startsAt: at(date(8), '09:00') }));
    });

    it('cannot be exceeded by parallel bookings from one phone', async () => {
      await book({ startsAt: at(date(3), '09:00') }).expect(201);
      const results = await Promise.all(
        ['10:00', '11:00', '12:00', '13:00'].map((time, i) =>
          book({ startsAt: at(date(3), time) }).set('X-Forwarded-For', `198.51.100.${200 + i}`),
        ),
      );
      expect(results.map((r) => r.status).sort()).toEqual([201, 403, 403, 403]);
      expect(await count('bookings')).toBe(2);
    });
  });

  describe('per IP', () => {
    it('allows 5 successful bookings per hour; failed attempts do not count', async () => {
      await setPhoneLimit(50);
      // Two failed attempts first (an invented time → SLOT_TAKEN).
      for (let i = 0; i < 2; i++) {
        await book({ startsAt: at(date(3), '09:07'), phone: `+4850110000${i}` }).expect(409);
      }
      for (let i = 0; i < 5; i++) {
        await book({ startsAt: at(date(3 + i), '09:00'), phone: `+4850120000${i}` }).expect(201);
      }
      const res = await book({ startsAt: at(date(9), '09:00'), phone: '+48501300000' });
      expect(res.status).toBe(429);
      expect(res.body.error.code).toBe('TOO_MANY_BOOKINGS');
      // Another IP is not affected.
      await book({ startsAt: at(date(9), '09:00'), phone: '+48501300001' })
        .set('X-Forwarded-For', '198.51.100.250')
        .expect(201);
    });

    it('caps attempts per hour, successful or not', async () => {
      let limited = false;
      for (let i = 0; i < 25 && !limited; i++) {
        limited = (await book({ startsAt: at(date(3), '09:07') })).status === 429;
      }
      expect(limited).toBe(true);
    });
  });
});
