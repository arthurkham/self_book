import type { INestApplication } from '@nestjs/common';
import { AvailabilitySchema, ServiceSchema, SlotsSchema } from '@selfbook/contracts';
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
    end: '12:00',
  })),
};

describe('booking availability', () => {
  let db: TestDatabase;
  let pool: Pool;
  let app: INestApplication;
  let cookie: string;
  let serviceId: string;

  const http = () => request(app.getHttpServer());
  const send = (method: 'post' | 'put', path: string, body: object) =>
    http()[method](`/api${path}`).set('Origin', TEST_ORIGIN).set('Cookie', cookie).send(body);
  /** A date well inside the default 2 h lead time and 60-day horizon. */
  const inAWeek = () => addDays(localToday(Date.now(), TZ), 7);

  beforeAll(async () => {
    db = await startTestDatabase();
    await migrateTestDatabase(db.url);
    pool = new Pool({ connectionString: db.url });
    app = await createTestApp(db.url, { env: TEST_ADMIN_ENV });
    cookie = await loginCookie(app);
    await send('put', '/admin/schedule/working-hours', ALL_WEEK).expect(200);
    const res = await send('post', '/admin/services', {
      name: { pl: 'Manicure' },
      durationMin: 60,
      bufferAfterMin: 0,
      priceType: 'FIXED',
      priceMinor: 10000,
    }).expect(201);
    serviceId = ServiceSchema.parse(res.body).id;
  });

  beforeEach(async () => {
    await pool.query('DELETE FROM time_blocks; DELETE FROM days_off;');
    await pool.query('UPDATE services SET is_active = true, archived_at = NULL');
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
    await db?.stop();
  });

  it('lists free slots of a date in the salon timezone', async () => {
    const date = inAWeek();
    const res = await http()
      .get(`/api/booking/slots?serviceId=${serviceId}&date=${date}`)
      .expect(200);
    const body = SlotsSchema.parse(res.body);
    expect(body.timezone).toBe(TZ);
    expect(body.slots.map((s) => s.time)).toEqual([
      '09:00',
      '09:15',
      '09:30',
      '09:45',
      '10:00',
      '10:15',
      '10:30',
      '10:45',
      '11:00',
    ]);
    expect(body.slots[0]?.startsAt).toBe(new Date(localToEpoch(date, '09:00', TZ)).toISOString());
  });

  it('keeps a buffer running past midnight clear of the next day (ticket 15b)', async () => {
    const lateHours = { days: ALL_WEEK.days.map((d) => ({ ...d, start: '22:00', end: '24:00' })) };
    await send('put', '/admin/schedule/working-hours', lateHours).expect(200);
    await pool.query(
      `INSERT INTO salon_settings (id, data) VALUES (1, '{"slotRules":{"allowBufferPastClosing":true}}')
       ON CONFLICT (id) DO UPDATE SET data = salon_settings.data || excluded.data`,
    );
    try {
      const res = await send('post', '/admin/services', {
        name: { pl: 'Henna' },
        durationMin: 30,
        bufferAfterMin: 30,
        priceType: 'FIXED',
        priceMinor: 5000,
      }).expect(201);
      const lateServiceId = ServiceSchema.parse(res.body).id;
      const date = inAWeek();
      const next = addDays(date, 1);
      await send('post', '/admin/time-blocks', {
        startsAt: new Date(localToEpoch(next, '00:00', TZ)).toISOString(),
        endsAt: new Date(localToEpoch(next, '01:00', TZ)).toISOString(),
      }).expect(201);

      const slots = await http()
        .get(`/api/booking/slots?serviceId=${lateServiceId}&date=${date}`)
        .expect(200);
      // 23:15 and 23:30 would end their buffer inside the block that starts at midnight.
      expect(SlotsSchema.parse(slots.body).slots.map((s) => s.time)).toEqual([
        '22:00',
        '22:15',
        '22:30',
        '22:45',
        '23:00',
      ]);
    } finally {
      await pool.query(`UPDATE salon_settings SET data = data - 'slotRules'`);
      await send('put', '/admin/schedule/working-hours', ALL_WEEK).expect(200);
    }
  });

  it('removes slots covered by a time block', async () => {
    const date = inAWeek();
    await send('post', '/admin/time-blocks', {
      startsAt: new Date(localToEpoch(date, '09:30', TZ)).toISOString(),
      endsAt: new Date(localToEpoch(date, '11:30', TZ)).toISOString(),
    }).expect(201);
    const res = await http()
      .get(`/api/booking/slots?serviceId=${serviceId}&date=${date}`)
      .expect(200);
    expect(SlotsSchema.parse(res.body).slots.map((s) => s.time)).toEqual([]);
  });

  it('returns no slots on a day off and leaves it out of the month', async () => {
    const date = inAWeek();
    await send('post', '/admin/schedule/days-off', { date }).expect(200);
    const slots = await http()
      .get(`/api/booking/slots?serviceId=${serviceId}&date=${date}`)
      .expect(200);
    expect(SlotsSchema.parse(slots.body).slots).toEqual([]);
    const month = date.slice(0, 7);
    const res = await http()
      .get(`/api/booking/availability?serviceId=${serviceId}&month=${month}`)
      .expect(200);
    expect(AvailabilitySchema.parse(res.body).availableDates).not.toContain(date);
  });

  it('lists available dates of a month within today and the horizon', async () => {
    const today = localToday(Date.now(), TZ);
    const res = await http()
      .get(`/api/booking/availability?serviceId=${serviceId}&month=${today.slice(0, 7)}`)
      .expect(200);
    const body = AvailabilitySchema.parse(res.body);
    expect(body.today).toBe(today);
    expect(body.lastBookableDate).toBe(addDays(today, 60));
    expect(body.availableDates.every((d) => d >= today && d.startsWith(today.slice(0, 7)))).toBe(
      true,
    );
    // Every day is a working day, so every date after today is available.
    const tomorrow = addDays(today, 1);
    if (tomorrow.startsWith(today.slice(0, 7))) expect(body.availableDates).toContain(tomorrow);
  });

  it('returns no dates for a month beyond the horizon or in the past', async () => {
    for (const month of ['2020-01', '2099-01']) {
      const res = await http()
        .get(`/api/booking/availability?serviceId=${serviceId}&month=${month}`)
        .expect(200);
      expect(AvailabilitySchema.parse(res.body).availableDates).toEqual([]);
    }
  });

  it('returns 404 for an inactive, archived or unknown service', async () => {
    const date = inAWeek();
    await pool.query('UPDATE services SET is_active = false');
    await http().get(`/api/booking/slots?serviceId=${serviceId}&date=${date}`).expect(404);
    await pool.query('UPDATE services SET is_active = true, archived_at = now()');
    await http().get(`/api/booking/slots?serviceId=${serviceId}&date=${date}`).expect(404);
    await http()
      .get(`/api/booking/slots?serviceId=00000000-0000-4000-8000-000000000000&date=${date}`)
      .expect(404);
  });

  it('validates the query', async () => {
    await http().get(`/api/booking/slots?serviceId=${serviceId}&date=2026-02-30`).expect(400);
    await http().get(`/api/booking/slots?serviceId=nope&date=${inAWeek()}`).expect(400);
    await http().get(`/api/booking/availability?serviceId=${serviceId}&month=2026-13`).expect(400);
  });

  // Last: it uses up the per-IP allowance of this app instance.
  it('limits requests per IP', async () => {
    const path = `/api/booking/slots?serviceId=${serviceId}&date=${inAWeek()}`;
    let limited = false;
    for (let i = 0; i < 70 && !limited; i++) {
      limited = (await http().get(path)).status === 429;
    }
    expect(limited).toBe(true);
  });
});
