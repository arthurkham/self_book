import type { INestApplication } from '@nestjs/common';
import {
  AdminBookingListSchema,
  AdminBookingSchema,
  CreateBookingResponseSchema,
  ServiceSchema,
  UnacknowledgedBookingsSchema,
} from '@selfbook/contracts';
import { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { addDays, localToday, localToEpoch } from '../src/booking/slots';
import { createTestApp, TEST_ORIGIN } from './support/app';
import { loginCookie, TEST_ADMIN_ENV } from './support/auth';
import { migrateTestDatabase, startTestDatabase, type TestDatabase } from './support/database';

const TZ = 'Europe/Warsaw';

describe('admin bookings', () => {
  let db: TestDatabase;
  let pool: Pool;
  let app: INestApplication;
  let cookie: string;
  let serviceId: string;
  let ip = 0;

  const http = () => request(app.getHttpServer());
  const get = (path: string) => http().get(`/api${path}`).set('Cookie', cookie);
  const post = (path: string, body?: object) =>
    http().post(`/api${path}`).set('Origin', TEST_ORIGIN).set('Cookie', cookie).send(body);
  const day = (offset: number) => addDays(localToday(Date.now(), TZ), offset);
  const at = (d: string, time: string) => new Date(localToEpoch(d, time, TZ)).toISOString();

  /** A guest booking through the public API; returns the booking id. */
  async function guestBooking(startsAt: string, name = 'Anna Nowak'): Promise<string> {
    const res = await http()
      .post('/api/booking')
      .set('Origin', TEST_ORIGIN)
      .set('X-Forwarded-For', `203.0.113.${++ip}`)
      .send({
        serviceId,
        startsAt,
        name,
        phone: `+4850${String(1_000_000 + ip)}`,
        email: 'anna@example.com',
        comment: 'Proszę o krótkie paznokcie',
        privacyAccepted: true,
        privacyPolicyVersion: 'a1b2c3d4e5f6',
      })
      .expect(201);
    const { publicId } = CreateBookingResponseSchema.parse(res.body);
    const { rows } = await pool.query('SELECT id FROM bookings WHERE public_id = $1', [publicId]);
    return rows[0].id as string;
  }

  /** Moves a booking into the past (visit already started), bypassing the slot rules. */
  const moveToPast = (id: string) =>
    pool.query(
      `UPDATE bookings SET starts_at = now() - interval '2 hours',
              ends_at = now() - interval '1 hour', blocked_until = now() - interval '1 hour'
        WHERE id = $1`,
      [id],
    );

  beforeAll(async () => {
    db = await startTestDatabase();
    await migrateTestDatabase(db.url);
    pool = new Pool({ connectionString: db.url });
    app = await createTestApp(db.url, { env: TEST_ADMIN_ENV });
    cookie = await loginCookie(app);
    await http()
      .put('/api/admin/schedule/working-hours')
      .set('Origin', TEST_ORIGIN)
      .set('Cookie', cookie)
      .send({
        days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
          weekday,
          isWorking: true,
          start: '09:00',
          end: '17:00',
        })),
      })
      .expect(200);
    const res = await post('/admin/services', {
      name: { pl: 'Manicure', en: 'Manicure EN' },
      durationMin: 60,
      bufferAfterMin: 15,
      priceType: 'FIXED',
      priceMinor: 10000,
    }).expect(201);
    serviceId = ServiceSchema.parse(res.body).id;
    await pool.query(
      `INSERT INTO salon_settings (id, data) VALUES (1, '{"antiSpam":{"maxActiveFutureBookingsPerPhone":50}}')`,
    );
  });

  beforeEach(async () => {
    await pool.query('DELETE FROM booking_rejections; DELETE FROM bookings; DELETE FROM clients;');
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
    await db?.stop();
  });

  it('lists bookings overlapping the range; cancelled ones only on request', async () => {
    const d = day(3);
    const a = await guestBooking(at(d, '09:00'), 'Anna');
    const b = await guestBooking(at(d, '11:00'), 'Basia');
    await guestBooking(at(day(10), '09:00'), 'Outside');
    await pool.query(
      `UPDATE bookings SET status = 'CANCELLED', cancelled_at = now() WHERE id = $1`,
      [b],
    );

    const range = `from=${at(d, '00:00')}&to=${at(addDays(d, 1), '00:00')}`;
    const res = await get(`/admin/bookings?${range}`).expect(200);
    const list = AdminBookingListSchema.parse(res.body).items;
    expect(list.map((i) => i.id)).toEqual([a]);
    expect(list[0]).toMatchObject({
      status: 'CONFIRMED',
      startsAt: at(d, '09:00'),
      endsAt: at(d, '10:00'),
      blockedUntil: at(d, '10:15'),
      clientName: 'Anna',
      serviceNames: [{ pl: 'Manicure', en: 'Manicure EN' }],
      online: true,
      isNew: true,
    });

    const all = await get(`/admin/bookings?${range}&includeCancelled=true`).expect(200);
    expect(AdminBookingListSchema.parse(all.body).items.map((i) => i.clientName)).toEqual([
      'Anna',
      'Basia',
    ]);
  });

  it('includes a booking whose buffer reaches into the range', async () => {
    const d = day(4);
    await guestBooking(at(d, '09:00'));
    const res = await get(`/admin/bookings?from=${at(d, '10:05')}&to=${at(d, '12:00')}`).expect(
      200,
    );
    expect(AdminBookingListSchema.parse(res.body).items).toHaveLength(1);
  });

  it('validates the range', async () => {
    await get('/admin/bookings?from=2026-12-01T00:00:00Z&to=2026-11-01T00:00:00Z').expect(400);
    await get('/admin/bookings?from=2026-01-01T00:00:00Z&to=2026-06-01T00:00:00Z').expect(400);
  });

  it('shows the booking card with client details', async () => {
    const id = await guestBooking(at(day(3), '09:00'));
    const res = await get(`/admin/bookings/${id}`).expect(200);
    const card = AdminBookingSchema.parse(res.body);
    expect(card).toMatchObject({
      id,
      status: 'CONFIRMED',
      version: 1,
      online: true,
      acknowledgedAt: null,
      clientName: 'Anna Nowak',
      // The guest's email is the booking's own; the card has none until the admin sets it.
      clientEmail: 'anna@example.com',
      client: { email: null, isBlocked: false },
      comment: 'Proszę o krótkie paznokcie',
      items: [
        { serviceName: { pl: 'Manicure' }, durationMin: 60, priceType: 'FIXED', priceMinor: 10000 },
      ],
      cancelledAt: null,
    });
    expect(card.client.phone).toMatch(/^\+48/);
    await get('/admin/bookings/00000000-0000-4000-8000-000000000000').expect(404);
  });

  describe('status changes', () => {
    it('cancels with a reason; CANCELLED is terminal and frees the slot', async () => {
      const d = day(3);
      const id = await guestBooking(at(d, '09:00'));
      const res = await post(`/admin/bookings/${id}/status`, {
        status: 'CANCELLED',
        version: 1,
        cancelReason: 'Klientka zadzwoniła',
      }).expect(200);
      const card = AdminBookingSchema.parse(res.body);
      expect(card).toMatchObject({
        status: 'CANCELLED',
        version: 2,
        cancelReason: 'Klientka zadzwoniła',
      });
      expect(card.cancelledAt).not.toBeNull();
      expect(card.acknowledgedAt).not.toBeNull();
      const { rows } = await pool.query('SELECT cancelled_by_user_id FROM bookings WHERE id = $1', [
        id,
      ]);
      expect(rows[0].cancelled_by_user_id).not.toBeNull();

      const again = await post(`/admin/bookings/${id}/status`, { status: 'CONFIRMED', version: 2 });
      expect(again.status).toBe(400);
      expect(again.body.error.code).toBe('INVALID_STATUS_CHANGE');

      // The same time can be booked again.
      await guestBooking(at(d, '09:00'), 'Basia');
    });

    it('allows COMPLETED / NO_SHOW only after the visit started, and reverting them', async () => {
      const id = await guestBooking(at(day(3), '09:00'));
      const early = await post(`/admin/bookings/${id}/status`, { status: 'COMPLETED', version: 1 });
      expect(early.status).toBe(400);
      expect(early.body.error.code).toBe('VISIT_NOT_STARTED');

      await moveToPast(id);
      await post(`/admin/bookings/${id}/status`, { status: 'NO_SHOW', version: 1 }).expect(200);
      await post(`/admin/bookings/${id}/status`, { status: 'CONFIRMED', version: 2 }).expect(200);
      const res = await post(`/admin/bookings/${id}/status`, {
        status: 'COMPLETED',
        version: 3,
      }).expect(200);
      expect(AdminBookingSchema.parse(res.body)).toMatchObject({ status: 'COMPLETED', version: 4 });
    });

    it('answers 409 STALE_VERSION for an outdated version', async () => {
      const id = await guestBooking(at(day(3), '09:00'));
      await post(`/admin/bookings/${id}/status`, { status: 'CANCELLED', version: 1 }).expect(200);
      const res = await post(`/admin/bookings/${id}/status`, { status: 'CANCELLED', version: 1 });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('STALE_VERSION');
    });

    it('validates the input and answers 404 for an unknown booking', async () => {
      const id = await guestBooking(at(day(3), '09:00'));
      await post(`/admin/bookings/${id}/status`, { status: 'DONE', version: 1 }).expect(400);
      await post(`/admin/bookings/${id}/status`, {
        status: 'CANCELLED',
        version: 1,
        cancelReason: 'x'.repeat(501),
      }).expect(400);
      await post('/admin/bookings/00000000-0000-4000-8000-000000000000/status', {
        status: 'CANCELLED',
        version: 1,
      }).expect(404);
    });
  });

  describe('new bookings badge', () => {
    it('counts unseen bookings, newest first; acknowledging clears them', async () => {
      const first = await guestBooking(at(day(3), '09:00'), 'First');
      const second = await guestBooking(at(day(3), '11:00'), 'Second');
      const cancelled = await guestBooking(at(day(3), '13:00'), 'Cancelled');
      await pool.query(
        `UPDATE bookings SET status = 'CANCELLED', cancelled_at = now() WHERE id = $1`,
        [cancelled],
      );

      let res = await get('/admin/bookings/unacknowledged').expect(200);
      let badge = UnacknowledgedBookingsSchema.parse(res.body);
      expect(badge.count).toBe(2);
      expect(badge.items.map((i) => i.id)).toEqual([second, first]);

      await post(`/admin/bookings/${first}/acknowledge`).expect(204);
      await post(`/admin/bookings/${first}/acknowledge`).expect(204); // idempotent
      res = await get('/admin/bookings/unacknowledged').expect(200);
      badge = UnacknowledgedBookingsSchema.parse(res.body);
      expect(badge.count).toBe(1);
      expect(badge.items[0]?.clientName).toBe('Second');
      await post('/admin/bookings/00000000-0000-4000-8000-000000000000/acknowledge').expect(404);
    });
  });

  it('requires a session and our origin', async () => {
    await http().get('/api/admin/bookings/unacknowledged').expect(401);
    const id = await guestBooking(at(day(3), '09:00'));
    await http()
      .post(`/api/admin/bookings/${id}/acknowledge`)
      .set('Origin', 'https://evil.example')
      .set('Cookie', cookie)
      .expect(403);
  });
});
