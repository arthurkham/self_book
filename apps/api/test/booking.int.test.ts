import type { INestApplication } from '@nestjs/common';
import {
  type CreateBookingRequestInput,
  CreateBookingResponseSchema,
  PublicBookingSchema,
  ServiceSchema,
  SlotsSchema,
} from '@selfbook/contracts';
import { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { BookingAvailabilityService } from '../src/booking/booking-availability.service';
import { BookingService, pgErrorCode } from '../src/booking/booking.service';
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
    end: '12:00',
  })),
};
const POLICY_VERSION = 'a1b2c3d4e5f6';

describe('guest booking', () => {
  let db: TestDatabase;
  let pool: Pool;
  let app: INestApplication;
  let cookie: string;
  let serviceId: string;
  let dayOffset = 3;
  let ipCounter = 0;
  let clientIp = '203.0.113.0';

  const http = () => request(app.getHttpServer());
  const adminSend = (method: 'post' | 'put', path: string, body: object) =>
    http()[method](`/api${path}`).set('Origin', TEST_ORIGIN).set('Cookie', cookie).send(body);
  /** A fresh date for every test: inside the 2 h lead time and the 60-day horizon. */
  const nextDate = () => addDays(localToday(Date.now(), TZ), dayOffset++);
  const at = (date: string, time: string) => new Date(localToEpoch(date, time, TZ)).toISOString();
  const book = (overrides: Partial<CreateBookingRequestInput> & { startsAt: string }) =>
    http()
      .post('/api/booking')
      .set('Origin', TEST_ORIGIN)
      .set('X-Forwarded-For', clientIp)
      .send({
        serviceId,
        name: 'Anna Nowak',
        phone: '500 600 700',
        email: '',
        comment: '',
        privacyAccepted: true,
        privacyPolicyVersion: POLICY_VERSION,
        ...overrides,
      });
  const slotTimes = async (date: string) => {
    const res = await http().get(`/api/booking/slots?serviceId=${serviceId}&date=${date}`);
    return SlotsSchema.parse(res.body).slots.map((s) => s.time);
  };

  beforeAll(async () => {
    db = await startTestDatabase();
    await migrateTestDatabase(db.url);
    pool = new Pool({ connectionString: db.url });
    app = await createTestApp(db.url, { env: TEST_ADMIN_ENV });
    cookie = await loginCookie(app);
    await adminSend('put', '/admin/schedule/working-hours', ALL_WEEK).expect(200);
    const res = await adminSend('post', '/admin/services', {
      name: { pl: 'Manicure hybrydowy', en: 'Gel manicure' },
      durationMin: 60,
      bufferAfterMin: 15,
      priceType: 'FIXED',
      priceMinor: 12000,
    }).expect(201);
    serviceId = ServiceSchema.parse(res.body).id;
    // Anti-spam rules have their own test file; here one phone may book freely.
    await pool.query(
      `INSERT INTO salon_settings (id, data) VALUES (1, '{"antiSpam":{"maxActiveFutureBookingsPerPhone":50}}')`,
    );
  });

  beforeEach(async () => {
    // Every test books from its own client IP (via the trusted proxy header), so the per-IP
    // limit, tested last, never interferes with the other tests.
    clientIp = `203.0.113.${++ipCounter}`;
    await pool.query('DELETE FROM bookings; DELETE FROM clients;');
    await pool.query('UPDATE services SET is_active = true, archived_at = NULL');
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
    await db?.stop();
  });

  it('books a free slot as CONFIRMED with a service snapshot and the guest consent', async () => {
    const date = nextDate();
    const res = await book({
      startsAt: at(date, '09:00'),
      email: 'Anna@Example.com',
      comment: 'Short nails please',
    }).expect(201);
    const { publicId } = CreateBookingResponseSchema.parse(res.body);

    const { rows } = await pool.query(
      `SELECT b.*, c.phone, c.name AS c_name, c.email AS c_email,
              i.service_name, i.duration_min, i.price_type, i.price_minor
         FROM bookings b JOIN clients c ON c.id = b.client_id
         JOIN booking_items i ON i.booking_id = b.id
        WHERE b.public_id = $1`,
      [publicId],
    );
    expect(rows).toHaveLength(1);
    const b = rows[0];
    expect(b.status).toBe('CONFIRMED');
    expect(b.created_by_user_id).toBeNull();
    expect(b.client_name).toBe('Anna Nowak');
    expect(b.starts_at.toISOString()).toBe(at(date, '09:00'));
    expect(b.ends_at.toISOString()).toBe(at(date, '10:00'));
    expect(b.blocked_until.toISOString()).toBe(at(date, '10:15'));
    expect(b.comment).toBe('Short nails please');
    expect(b.privacy_accepted_at).toBeInstanceOf(Date);
    expect(b.privacy_policy_version).toBe(POLICY_VERSION);
    expect(b.phone).toBe('+48500600700');
    // The guest's email is stored on the booking only, never on the client card (ticket 15b).
    expect(b.c_email).toBeNull();
    expect(b.client_email).toBe('anna@example.com');
    expect(b.service_name).toEqual({ pl: 'Manicure hybrydowy', en: 'Gel manicure' });
    expect([b.duration_min, b.price_type, b.price_minor]).toEqual([60, 'FIXED', 12000]);
  });

  it('removes the booked time and its buffer from the free slots', async () => {
    const date = nextDate();
    await book({ startsAt: at(date, '09:00') }).expect(201);
    // Busy 09:00–10:15; a 60 + 15 min service fits from 10:15 to 11:45 at the latest.
    expect(await slotTimes(date)).toEqual(['10:15', '10:30', '10:45']);
  });

  it('frees the slot again when the booking is cancelled', async () => {
    const date = nextDate();
    await book({ startsAt: at(date, '09:00') }).expect(201);
    await pool.query(`UPDATE bookings SET status = 'CANCELLED', cancelled_at = now()`);
    expect(await slotTimes(date)).toContain('09:00');
  });

  it('answers 409 SLOT_TAKEN for a taken, overlapping or invented time', async () => {
    const date = nextDate();
    await book({ startsAt: at(date, '09:00') }).expect(201);
    for (const startsAt of [at(date, '09:00'), at(date, '09:30'), at(date, '09:07')]) {
      const res = await book({ startsAt, phone: '501 000 000' }).expect(409);
      expect(res.body.error.code).toBe('SLOT_TAKEN');
    }
  });

  it('lets exactly one of several concurrent overlapping bookings succeed', async () => {
    const date = nextDate();
    const results = await Promise.all(
      ['09:00', '09:00', '09:15', '09:30', '09:45'].map((time, i) =>
        book({ startsAt: at(date, time), phone: `+4850200000${i}` }),
      ),
    );
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([201, 409, 409, 409, 409]);
    for (const r of results.filter((r) => r.status === 409)) {
      expect(r.body.error.code).toBe('SLOT_TAKEN');
    }
    const { rows } = await pool.query('SELECT count(*)::int AS n FROM bookings');
    expect(rows[0].n).toBe(1);
  });

  it('turns a constraint violation into SLOT_TAKEN when both requests pass the slot check', async () => {
    // Simulate the race window: the engine check (stale read) says the slot is free for both.
    const date = nextDate();
    const startsAt = at(date, '09:00');
    const spy = vi
      .spyOn(app.get(BookingAvailabilityService), 'slots')
      .mockResolvedValue({ date, timezone: TZ, slots: [{ startsAt, time: '09:00' }] });
    try {
      const service = app.get(BookingService);
      const input = {
        serviceId,
        startsAt,
        name: 'Anna',
        email: '',
        comment: '',
        privacyAccepted: true as const,
        privacyPolicyVersion: POLICY_VERSION,
        website: '',
      };
      const results = await Promise.allSettled([
        service.createGuestBooking({ ...input, phone: '+48503000001' }, '203.0.113.250'),
        service.createGuestBooking({ ...input, phone: '+48503000002' }, '203.0.113.251'),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
      const rejected = results.find((r) => r.status === 'rejected')!;
      expect(rejected.reason.getStatus()).toBe(409);
      expect(rejected.reason.getResponse()).toMatchObject({ code: 'SLOT_TAKEN' });
    } finally {
      spy.mockRestore();
    }
  });

  it('enforces non-overlap in the database itself; cancelled bookings do not block', async () => {
    const date = nextDate();
    await book({ startsAt: at(date, '09:00') }).expect(201);
    const insertOverlap = (status: string, cancelledAt: string | null) =>
      pool.query(
        `INSERT INTO bookings (public_id, master_profile_id, client_id, client_name,
                               starts_at, ends_at, blocked_until, status, cancelled_at)
         SELECT $1, master_profile_id, client_id, 'X', $2, $3, $3, $4, $5 FROM bookings LIMIT 1`,
        [
          `test-${status}-xxxxxxxxxxxxxxx`.slice(0, 22),
          at(date, '10:00'),
          at(date, '11:00'),
          status,
          cancelledAt,
        ],
      );
    // 10:00 overlaps the buffer (until 10:15).
    const err = await insertOverlap('CONFIRMED', null).catch((e: unknown) => e);
    expect(pgErrorCode(err)).toBe('23P01');
    await expect(insertOverlap('CANCELLED', new Date().toISOString())).resolves.toBeDefined();
  });

  it('upserts the client by phone; the form never writes the card (ticket 15b)', async () => {
    const date = nextDate();
    const snapshots = async () =>
      (await pool.query('SELECT client_name, client_email FROM bookings ORDER BY starts_at')).rows;
    const card = async () => (await pool.query('SELECT name, email FROM clients')).rows;

    // A new card gets the name but not the email: the phone may be someone else's.
    await book({ startsAt: at(date, '09:00'), email: 'anna@example.com' }).expect(201);
    expect(await card()).toEqual([{ name: 'Anna Nowak', email: null }]);

    // Someone else typing this phone changes neither the name nor the (empty) email.
    await book({
      startsAt: at(date, '10:15'),
      name: 'Mallory',
      phone: '+48 500-600-700',
      email: 'mallory@example.com',
    }).expect(201);
    expect(await card()).toEqual([{ name: 'Anna Nowak', email: null }]);

    // Once the admin set the card's email, a guest without an email still gets none.
    await pool.query(`UPDATE clients SET email = 'anna@example.com'`);
    await book({ startsAt: at(nextDate(), '09:00'), name: 'Anna K.' }).expect(201);
    expect(await card()).toEqual([{ name: 'Anna Nowak', email: 'anna@example.com' }]);

    expect(await snapshots()).toEqual([
      { client_name: 'Anna Nowak', client_email: 'anna@example.com' },
      { client_name: 'Mallory', client_email: 'mallory@example.com' },
      { client_name: 'Anna K.', client_email: null },
    ]);
  });

  it('shows the confirmation without any personal data of the guest', async () => {
    const date = nextDate();
    const res = await book({
      startsAt: at(date, '10:45'),
      email: 'anna@example.com',
      comment: 'secret',
    }).expect(201);
    const { publicId } = CreateBookingResponseSchema.parse(res.body);

    const page = await http().get(`/api/booking/public/${publicId}`).expect(200);
    expect(PublicBookingSchema.strict().parse(page.body)).toEqual({
      publicId,
      status: 'CONFIRMED',
      version: 1,
      startsAt: at(date, '10:45'),
      endsAt: at(date, '11:45'),
      items: [
        {
          serviceName: { pl: 'Manicure hybrydowy', en: 'Gel manicure' },
          durationMin: 60,
          priceType: 'FIXED',
          priceMinor: 12000,
        },
      ],
    });
    const body = JSON.stringify(page.body);
    for (const pii of ['Anna', '500', 'example.com', 'secret']) expect(body).not.toContain(pii);
  });

  it('keeps the snapshot when the service changes later', async () => {
    const res = await book({ startsAt: at(nextDate(), '09:00') }).expect(201);
    const { publicId } = CreateBookingResponseSchema.parse(res.body);
    await pool.query(`UPDATE services SET price_minor = 99900, name = '{"pl":"Inna","en":""}'`);
    const page = await http().get(`/api/booking/public/${publicId}`).expect(200);
    expect(page.body.items[0]).toMatchObject({
      priceMinor: 12000,
      serviceName: { pl: 'Manicure hybrydowy' },
    });
    await pool.query(
      `UPDATE services SET price_minor = 12000, name = '{"pl":"Manicure hybrydowy","en":"Gel manicure"}'`,
    );
  });

  it('answers 404 for an unknown booking and 400 for a malformed id', async () => {
    await http().get('/api/booking/public/AAAAAAAAAAAAAAAAAAAAAA').expect(404);
    await http().get('/api/booking/public/not-an-id').expect(400);
  });

  it('validates the form: phone, consent, policy version, name', async () => {
    const startsAt = at(nextDate(), '09:00');
    const cases: Partial<CreateBookingRequestInput>[] = [
      { phone: '123' },
      { privacyAccepted: false as never },
      { privacyPolicyVersion: 'v1' },
      { name: '   ' },
      { email: 'not-an-email' },
    ];
    for (const overrides of cases) {
      const res = await book({ startsAt, ...overrides }).expect(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
    const { rows } = await pool.query('SELECT count(*)::int AS n FROM bookings');
    expect(rows[0].n).toBe(0);
  });

  it('answers 404 for a service that is not bookable', async () => {
    await pool.query('UPDATE services SET is_active = false');
    await book({ startsAt: at(nextDate(), '09:00') }).expect(404);
  });

  it('limits bookings per IP', async () => {
    const date = nextDate();
    let limited = false;
    for (let i = 0; i < 25 && !limited; i++) {
      limited = (await book({ startsAt: at(date, '09:07') })).status === 429;
    }
    expect(limited).toBe(true);
  });
});
