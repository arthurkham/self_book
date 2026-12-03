import type { INestApplication } from '@nestjs/common';
import {
  AdminBookingSchema,
  type AdminCreateBookingInput,
  ApiErrorSchema,
  ClientListSchema,
  NeedsConfirmationDetailsSchema,
  PhoneTakenDetailsSchema,
  ServiceSchema,
  UnacknowledgedBookingsSchema,
} from '@selfbook/contracts';
import { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { addDays, localToday, localToEpoch } from '../src/booking/slots';
import { weekdayOf } from '../src/schedule/working-hours';
import { createTestApp, TEST_ORIGIN } from './support/app';
import { loginCookie, TEST_ADMIN, TEST_ADMIN_ENV } from './support/auth';
import { migrateTestDatabase, startTestDatabase, type TestDatabase } from './support/database';

const TZ = 'Europe/Warsaw';

describe('manual booking (admin)', () => {
  let db: TestDatabase;
  let pool: Pool;
  let app: INestApplication;
  let cookie: string;
  let serviceId: string;

  const http = () => request(app.getHttpServer());
  const get = (path: string) => http().get(`/api${path}`).set('Cookie', cookie);
  const post = (path: string, body?: object) =>
    http().post(`/api${path}`).set('Origin', TEST_ORIGIN).set('Cookie', cookie).send(body);
  const day = (offset: number) => addDays(localToday(Date.now(), TZ), offset);
  const at = (d: string, time: string) => new Date(localToEpoch(d, time, TZ)).toISOString();
  const errorOf = (body: unknown) => ApiErrorSchema.parse(body).error;
  const withPhone = { kind: 'new', name: 'Ewa Kowalska', phone: '600 100 200' } as const;

  const create = (overrides: Partial<AdminCreateBookingInput> = {}) =>
    post('/admin/bookings', {
      serviceId,
      startsAt: at(day(3), '10:00'),
      client: { kind: 'new', name: 'Ewa Kowalska' },
      ...overrides,
    });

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
  });

  beforeEach(async () => {
    await pool.query(
      'DELETE FROM booking_rejections; DELETE FROM bookings; DELETE FROM clients; DELETE FROM time_blocks; DELETE FROM days_off;',
    );
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
    await db?.stop();
  });

  it('books a new client: confirmed, acknowledged, created by the admin, service snapshot', async () => {
    const res = await create({ comment: 'Telefonicznie', client: withPhone }).expect(201);
    const booking = AdminBookingSchema.parse(res.body);
    expect(booking).toMatchObject({
      status: 'CONFIRMED',
      startsAt: at(day(3), '10:00'),
      endsAt: at(day(3), '11:00'),
      blockedUntil: at(day(3), '11:15'),
      online: false,
      clientName: 'Ewa Kowalska',
      client: { phone: '+48600100200', email: null, isBlocked: false },
      comment: 'Telefonicznie',
      items: [{ serviceName: { pl: 'Manicure', en: 'Manicure EN' }, durationMin: 60 }],
    });
    expect(booking.acknowledgedAt).not.toBeNull();

    const { rows } = await pool.query(
      `SELECT u.email FROM bookings b JOIN users u ON u.id = b.created_by_user_id WHERE b.id = $1`,
      [booking.id],
    );
    expect(rows[0].email).toBe(TEST_ADMIN.email);

    const badge = await get('/admin/bookings/unacknowledged').expect(200);
    expect(UnacknowledgedBookingsSchema.parse(badge.body).count).toBe(0);
  });

  it('books a new client without a phone, and an existing client by id', async () => {
    const a = AdminBookingSchema.parse(
      (await create({ client: { kind: 'new', name: 'Bez Telefonu' } }).expect(201)).body,
    );
    expect(a.client.phone).toBeNull();

    const b = AdminBookingSchema.parse(
      (
        await create({
          startsAt: at(day(3), '13:00'),
          client: { kind: 'existing', id: a.client.id },
        }).expect(201)
      ).body,
    );
    expect(b.client.id).toBe(a.client.id);
    expect(b.clientName).toBe('Bez Telefonu');
  });

  it('answers 404 CLIENT_NOT_FOUND for an unknown client', async () => {
    const res = await create({
      client: { kind: 'existing', id: '00000000-0000-4000-8000-000000000000' },
    }).expect(404);
    expect(errorOf(res.body).code).toBe('CLIENT_NOT_FOUND');
  });

  it('refuses a new client with a taken phone and names the owner', async () => {
    const first = AdminBookingSchema.parse((await create({ client: withPhone }).expect(201)).body);
    const res = await create({
      startsAt: at(day(4), '10:00'),
      client: { kind: 'new', name: 'Inna Osoba', phone: '+48 600 100 200' },
    }).expect(409);
    const error = errorOf(res.body);
    expect(error.code).toBe('PHONE_TAKEN');
    expect(PhoneTakenDetailsSchema.parse(error.details)).toEqual({
      client: { id: first.client.id, name: 'Ewa Kowalska' },
    });
    const { rows } = await pool.query('SELECT count(*)::int AS n FROM clients');
    expect(rows[0].n).toBe(1);
  });

  it('finds a client by exact phone', async () => {
    await create({ client: withPhone }).expect(201);
    const found = await get(`/admin/clients?phone=${encodeURIComponent('600100200')}`).expect(200);
    expect(ClientListSchema.parse(found.body).items.map((c) => c.name)).toEqual(['Ewa Kowalska']);
    const none = await get(`/admin/clients?phone=${encodeURIComponent('+48600100201')}`).expect(
      200,
    );
    expect(ClientListSchema.parse(none.body).items).toEqual([]);
    await get('/admin/clients?phone=123').expect(400);
  });

  it('books without the buffer when asked', async () => {
    const res = await create({ noBuffer: true }).expect(201);
    expect(AdminBookingSchema.parse(res.body).blockedUntil).toBe(at(day(3), '11:00'));
  });

  it('ignores lead time, horizon and the slot grid', async () => {
    await create({ startsAt: at(day(0), '16:00') }).expect((r) => {
      // Today at 16:00 is either soon (no lead time needed) or already past (IN_PAST only).
      if (r.status === 409) {
        expect(NeedsConfirmationDetailsSchema.parse(errorOf(r.body).details).warnings).toEqual([
          'IN_PAST',
        ]);
      } else expect(r.status).toBe(201);
    });
    await create({ startsAt: at(day(200), '10:00') }).expect(201);
    await create({ startsAt: at(day(5), '10:05') }).expect(201);
  });

  it('rejects a start off the 5-minute grid', async () => {
    await create({ startsAt: at(day(3), '10:07') }).expect(400);
  });

  it('asks to confirm outside hours, day off, time block and past; creates after confirming', async () => {
    const outside = await create({ startsAt: at(day(3), '16:30') }).expect(409);
    expect(errorOf(outside.body)).toMatchObject({
      code: 'NEEDS_CONFIRMATION',
      details: { warnings: ['OUTSIDE_HOURS'] },
    });

    await post('/admin/schedule/days-off', { date: day(4) }).expect(200);
    const off = await create({ startsAt: at(day(4), '10:00') }).expect(409);
    expect(errorOf(off.body).details).toEqual({ warnings: ['DAY_OFF'] });

    await post('/admin/time-blocks', {
      startsAt: at(day(5), '10:30'),
      endsAt: at(day(5), '12:00'),
      comment: 'Szkolenie',
    }).expect(201);
    const block = await create({ startsAt: at(day(5), '10:00') }).expect(409);
    expect(errorOf(block.body).details).toEqual({ warnings: ['TIME_BLOCK'] });

    const past = await create({ startsAt: at(day(-2), '10:00') }).expect(409);
    expect(errorOf(past.body).details).toEqual({ warnings: ['IN_PAST'] });

    // Nothing was created while asking.
    expect((await pool.query('SELECT count(*)::int AS n FROM bookings')).rows[0].n).toBe(0);

    await create({ startsAt: at(day(3), '16:30'), acceptWarnings: true }).expect(201);
    await create({
      startsAt: at(day(4), '10:00'),
      acceptWarnings: true,
      client: { kind: 'new', name: 'B' },
    }).expect(201);
  });

  it('treats a non-working weekday as a day off', async () => {
    const d = day(6);
    await http()
      .put('/api/admin/schedule/working-hours')
      .set('Origin', TEST_ORIGIN)
      .set('Cookie', cookie)
      .send({
        days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
          weekday,
          isWorking: weekday !== weekdayOf(d),
          start: '09:00',
          end: '17:00',
        })),
      })
      .expect(200);
    try {
      const res = await create({ startsAt: at(d, '10:00') }).expect(409);
      expect(errorOf(res.body).details).toEqual({ warnings: ['DAY_OFF'] });
    } finally {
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
    }
  });

  it('creates a past visit as COMPLETED; refuses COMPLETED in the future', async () => {
    const res = await create({
      startsAt: at(day(-2), '10:00'),
      status: 'COMPLETED',
      acceptWarnings: true,
    }).expect(201);
    expect(AdminBookingSchema.parse(res.body).status).toBe('COMPLETED');

    const future = await create({ status: 'NO_SHOW' }).expect(400);
    expect(errorOf(future.body).code).toBe('VISIT_NOT_STARTED');
  });

  it('answers 409 SLOT_TAKEN for an overlap with another booking, even when confirmed', async () => {
    await create().expect(201);
    const res = await create({
      startsAt: at(day(3), '11:00'), // inside the first booking's buffer
      client: { kind: 'new', name: 'Druga' },
      acceptWarnings: true,
    }).expect(409);
    expect(errorOf(res.body).code).toBe('SLOT_TAKEN');
    // The new client of the failed booking was rolled back too.
    expect((await pool.query('SELECT count(*)::int AS n FROM clients')).rows[0].n).toBe(1);
  });

  it('books a blocked client and ignores the per-phone limit', async () => {
    const first = AdminBookingSchema.parse((await create().expect(201)).body);
    await post(`/admin/clients/${first.client.id}/block`, { reason: 'Spam' }).expect(200);
    await pool.query(
      `INSERT INTO salon_settings (id, data) VALUES (1, '{"antiSpam":{"maxActiveFutureBookingsPerPhone":1}}')
       ON CONFLICT (id) DO UPDATE SET data = excluded.data`,
    );
    await create({
      startsAt: at(day(8), '10:00'),
      client: { kind: 'existing', id: first.client.id },
    }).expect(201);
  });

  it('books a hidden service but not an archived one', async () => {
    const hidden = ServiceSchema.parse(
      (
        await post('/admin/services', {
          name: { pl: 'Ukryta', en: '' },
          durationMin: 30,
          bufferAfterMin: 0,
          priceType: 'ON_REQUEST',
          priceMinor: null,
          isActive: false,
        }).expect(201)
      ).body,
    );
    expect(hidden.isActive).toBe(false);
    await create({ serviceId: hidden.id }).expect(201);
    await pool.query('UPDATE services SET archived_at = now() WHERE id = $1', [hidden.id]);
    await create({ serviceId: hidden.id, startsAt: at(day(9), '10:00') }).expect(404);
  });

  it('requires a session', async () => {
    await http().post('/api/admin/bookings').set('Origin', TEST_ORIGIN).send({}).expect(401);
  });
});
