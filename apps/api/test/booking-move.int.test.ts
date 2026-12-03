import type { INestApplication } from '@nestjs/common';
import {
  type AdminBooking,
  AdminBookingSchema,
  type AdminCreateBookingInput,
  ApiErrorSchema,
  MovePreviewSchema,
  PublicBookingSchema,
  ServiceSchema,
} from '@selfbook/contracts';
import { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { addDays, localToday, localToEpoch } from '../src/booking/slots';
import { createTestApp, TEST_ORIGIN } from './support/app';
import { loginCookie, TEST_ADMIN_ENV } from './support/auth';
import { migrateTestDatabase, startTestDatabase, type TestDatabase } from './support/database';

const TZ = 'Europe/Warsaw';

describe('move booking (ticket 15)', () => {
  let db: TestDatabase;
  let pool: Pool;
  let app: INestApplication;
  let cookie: string;
  let serviceId: string;

  const http = () => request(app.getHttpServer());
  const post = (path: string, body?: object) =>
    http().post(`/api${path}`).set('Origin', TEST_ORIGIN).set('Cookie', cookie).send(body);
  const day = (offset: number) => addDays(localToday(Date.now(), TZ), offset);
  const at = (d: string, time: string) => new Date(localToEpoch(d, time, TZ)).toISOString();
  const errorOf = (body: unknown) => ApiErrorSchema.parse(body).error;

  const create = async (overrides: Partial<AdminCreateBookingInput> = {}): Promise<AdminBooking> =>
    AdminBookingSchema.parse(
      (
        await post('/admin/bookings', {
          serviceId,
          startsAt: at(day(3), '10:00'),
          client: { kind: 'new', name: 'Ewa' },
          ...overrides,
        }).expect(201)
      ).body,
    );
  const move = (b: AdminBooking, startsAt: string, extra: object = {}) =>
    post(`/admin/bookings/${b.id}/move`, { startsAt, version: b.version, ...extra });
  const preview = (b: AdminBooking, startsAt: string) =>
    post(`/admin/bookings/${b.id}/move/preview`, { startsAt });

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
      name: { pl: 'Manicure', en: '' },
      durationMin: 60,
      bufferAfterMin: 15,
      priceType: 'FIXED',
      priceMinor: 10000,
    }).expect(201);
    serviceId = ServiceSchema.parse(res.body).id;
  });

  beforeEach(async () => {
    await pool.query(
      'DELETE FROM bookings; DELETE FROM clients; DELETE FROM time_blocks; DELETE FROM days_off;',
    );
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
    await db?.stop();
  });

  it('moves a booking, keeping duration and buffer, and raises the version', async () => {
    const b = await create();
    const res = await move(b, at(day(4), '13:00')).expect(200);
    const moved = AdminBookingSchema.parse(res.body);
    expect(moved).toMatchObject({
      startsAt: at(day(4), '13:00'),
      endsAt: at(day(4), '14:00'),
      blockedUntil: at(day(4), '14:15'),
      version: b.version + 1,
    });

    // The confirmation page (and its .ics SEQUENCE) sees the new version.
    const pub = await http().get(`/api/booking/public/${b.publicId}`).expect(200);
    expect(PublicBookingSchema.parse(pub.body)).toMatchObject({
      startsAt: at(day(4), '13:00'),
      version: b.version + 1,
    });
  });

  it('keeps a zero buffer when the booking had none', async () => {
    const b = await create({ noBuffer: true });
    const moved = AdminBookingSchema.parse((await move(b, at(day(4), '13:00')).expect(200)).body);
    expect(moved.blockedUntil).toBe(at(day(4), '14:00'));
  });

  it('previews warnings and conflicts without changing anything', async () => {
    const a = await create();
    const b = await create({ startsAt: at(day(3), '13:00'), client: { kind: 'new', name: 'B' } });
    await post('/admin/schedule/days-off', { date: day(5) }).expect(200);

    const free = MovePreviewSchema.parse((await preview(b, at(day(4), '11:00')).expect(200)).body);
    expect(free).toEqual({
      startsAt: at(day(4), '11:00'),
      endsAt: at(day(4), '12:00'),
      warnings: [],
      slotTaken: false,
    });

    const taken = MovePreviewSchema.parse((await preview(b, at(day(3), '10:30')).expect(200)).body);
    expect(taken.slotTaken).toBe(true);

    const off = MovePreviewSchema.parse((await preview(b, at(day(5), '10:00')).expect(200)).body);
    expect(off.warnings).toEqual(['DAY_OFF']);

    const late = MovePreviewSchema.parse((await preview(b, at(day(4), '16:30')).expect(200)).body);
    expect(late.warnings).toEqual(['OUTSIDE_HOURS']);

    // Moving onto its own old place does not count as taken.
    const self = MovePreviewSchema.parse((await preview(a, at(day(3), '10:15')).expect(200)).body);
    expect(self.slotTaken).toBe(false);

    const { rows } = await pool.query('SELECT version FROM bookings WHERE id = $1', [b.id]);
    expect(rows[0].version).toBe(b.version);
  });

  it('asks to confirm warnings, then moves', async () => {
    const b = await create();
    await post('/admin/time-blocks', {
      startsAt: at(day(4), '12:30'),
      endsAt: at(day(4), '13:30'),
      comment: '',
    }).expect(201);
    const res = await move(b, at(day(4), '12:00')).expect(409);
    expect(errorOf(res.body)).toMatchObject({
      code: 'NEEDS_CONFIRMATION',
      details: { warnings: ['TIME_BLOCK'] },
    });
    await move(b, at(day(4), '12:00'), { acceptWarnings: true }).expect(200);
  });

  it('refuses an overlap with another booking, even when confirmed', async () => {
    await create();
    const b = await create({ startsAt: at(day(3), '13:00'), client: { kind: 'new', name: 'B' } });
    const res = await move(b, at(day(3), '10:30'), { acceptWarnings: true }).expect(409);
    expect(errorOf(res.body).code).toBe('SLOT_TAKEN');
  });

  it('refuses a stale version', async () => {
    const b = await create();
    await move(b, at(day(4), '10:00')).expect(200);
    const res = await move(b, at(day(5), '10:00')).expect(409); // still the old version
    expect(errorOf(res.body).code).toBe('STALE_VERSION');
  });

  it('refuses moving into the past, a started visit and other statuses', async () => {
    const b = await create();
    const past = await move(b, at(day(-1), '10:00'), { acceptWarnings: true }).expect(400);
    expect(errorOf(past.body).code).toBe('MOVE_TO_PAST');
    const pastPreview = await preview(b, at(day(-1), '10:00')).expect(400);
    expect(errorOf(pastPreview.body).code).toBe('MOVE_TO_PAST');

    const started = await create({
      startsAt: at(day(-2), '10:00'),
      acceptWarnings: true,
      client: { kind: 'new', name: 'Past' },
    });
    const res = await move(started, at(day(6), '10:00')).expect(400);
    expect(errorOf(res.body).code).toBe('BOOKING_STARTED');

    await post(`/admin/bookings/${b.id}/status`, {
      status: 'CANCELLED',
      version: b.version,
    }).expect(200);
    const cancelled = await move({ ...b, version: b.version + 1 }, at(day(6), '12:00')).expect(400);
    expect(errorOf(cancelled.body).code).toBe('BOOKING_NOT_MOVABLE');
  });

  it('answers 404 for an unknown booking', async () => {
    await post('/admin/bookings/00000000-0000-4000-8000-000000000000/move', {
      startsAt: at(day(4), '10:00'),
      version: 1,
    }).expect(404);
  });
});
