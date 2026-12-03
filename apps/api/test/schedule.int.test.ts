import type { INestApplication } from '@nestjs/common';
import {
  ApiErrorSchema,
  DaysOffSchema,
  PublicOpeningHoursSchema,
  TimeBlockListSchema,
  TimeBlockSchema,
  WorkingHoursSchema,
} from '@selfbook/contracts';
import { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { ScheduleService } from '../src/schedule/schedule.service';
import { todayIn } from '../src/schedule/working-hours';
import { createTestApp, TEST_ORIGIN } from './support/app';
import { loginCookie, TEST_ADMIN_ENV } from './support/auth';
import { migrateTestDatabase, startTestDatabase, type TestDatabase } from './support/database';

const week = (overrides: Record<number, object> = {}) => ({
  days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
    weekday,
    isWorking: weekday <= 5,
    start: '09:00',
    end: '18:00',
    ...overrides[weekday],
  })),
});

/** `YYYY-MM-DD` that is `days` after today in the salon timezone. */
const dateFromToday = (days: number) => {
  const d = new Date(`${todayIn('Europe/Warsaw')}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/** The next date (from tomorrow on) falling on the given ISO weekday. */
const nextWeekday = (weekday: number) => {
  for (let i = 1; i <= 7; i++) {
    const date = dateFromToday(i);
    const day = new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
    if (day === weekday) return date;
  }
  throw new Error('unreachable');
};

describe('schedule', () => {
  let db: TestDatabase;
  let pool: Pool;
  let app: INestApplication;
  let cookie: string;

  const http = () => request(app.getHttpServer());
  const get = (path: string) => http().get(`/api${path}`).set('Cookie', cookie);
  const send = (method: 'post' | 'put' | 'delete', path: string, body?: object) => {
    const req = http()[method](`/api${path}`).set('Origin', TEST_ORIGIN).set('Cookie', cookie);
    return body ? req.send(body) : req;
  };

  beforeAll(async () => {
    db = await startTestDatabase();
    await migrateTestDatabase(db.url);
    pool = new Pool({ connectionString: db.url });
    app = await createTestApp(db.url, { env: TEST_ADMIN_ENV });
    cookie = await loginCookie(app);
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
    await db?.stop();
  });

  // Runs first, before any test changes the week: the bootstrap seeded the default hours.
  it('a fresh installation works Monday to Friday, 09:00–18:00', async () => {
    const res = await get('/admin/schedule/working-hours').expect(200);
    expect(WorkingHoursSchema.parse(res.body)).toEqual(week());
  });

  describe('working hours', () => {
    beforeEach(async () => {
      await send('put', '/admin/schedule/working-hours', week()).expect(200);
    });

    it('replaces the whole week; an unchecked day is a day off', async () => {
      const next = week({
        1: { isWorking: false },
        6: { isWorking: true, start: '10:00', end: '15:00' },
      });
      const res = await send('put', '/admin/schedule/working-hours', next).expect(200);
      expect(WorkingHoursSchema.parse(res.body)).toEqual(next);
      const { rows } = await pool.query<{ weekday: number }>(
        'SELECT weekday FROM schedule_intervals ORDER BY weekday',
      );
      expect(rows.map((r) => r.weekday)).toEqual([2, 3, 4, 5, 6]);
    });

    it('concurrent saves leave exactly one complete week (ticket 15b)', async () => {
      const early = week({ 1: { start: '07:00', end: '12:00' } });
      const late = week({ 1: { start: '13:00', end: '20:00' } });
      const saves = Array.from({ length: 10 }, (_, i) =>
        send('put', '/admin/schedule/working-hours', i % 2 === 0 ? early : late),
      );
      for (const res of await Promise.all(saves)) expect(res.status).toBe(200);
      const { rows } = await pool.query<{ weekday: number }>(
        'SELECT weekday FROM schedule_intervals ORDER BY weekday',
      );
      expect(rows.map((r) => r.weekday)).toEqual([1, 2, 3, 4, 5]);
      const current = WorkingHoursSchema.parse(
        (await get('/admin/schedule/working-hours').expect(200)).body,
      );
      expect([early, late]).toContainEqual(current);
    });

    it('accepts closing at 24:00', async () => {
      const res = await send(
        'put',
        '/admin/schedule/working-hours',
        week({ 5: { end: '24:00' } }),
      ).expect(200);
      expect(WorkingHoursSchema.parse(res.body).days[4]?.end).toBe('24:00');
    });

    it('rejects end before start and keeps the stored week', async () => {
      const res = await send(
        'put',
        '/admin/schedule/working-hours',
        week({ 1: { start: '18:00', end: '09:00' } }),
      ).expect(400);
      const error = ApiErrorSchema.parse(res.body).error;
      expect(error.code).toBe('VALIDATION_ERROR');
      expect(error.fields?.map((f) => f.path)).toContain('days.0.end');
      const current = await get('/admin/schedule/working-hours').expect(200);
      expect(current.body).toEqual(week());
    });

    it('shows the opening hours on the landing without a session', async () => {
      await send(
        'put',
        '/admin/schedule/working-hours',
        week({ 6: { isWorking: true, start: '10:00', end: '14:00' } }),
      );
      const res = await http().get('/api/schedule/public').expect(200);
      const { days } = PublicOpeningHoursSchema.parse(res.body);
      expect(days[0]).toEqual({ weekday: 1, intervals: [{ start: '09:00', end: '18:00' }] });
      expect(days[5]).toEqual({ weekday: 6, intervals: [{ start: '10:00', end: '14:00' }] });
      expect(days[6]).toEqual({ weekday: 7, intervals: [] });
    });

    it('requires a session for the admin endpoints', async () => {
      await http().get('/api/admin/schedule/working-hours').expect(401);
    });
  });

  describe('days off', () => {
    beforeEach(async () => {
      await pool.query('DELETE FROM days_off');
      await send('put', '/admin/schedule/working-hours', week()).expect(200);
    });

    it('adds, lists (earliest first) and removes days off idempotently', async () => {
      const a = dateFromToday(10);
      const b = dateFromToday(3);
      await send('post', '/admin/schedule/days-off', { date: a }).expect(200);
      const res = await send('post', '/admin/schedule/days-off', { date: b }).expect(200);
      expect(DaysOffSchema.parse(res.body).dates).toEqual([b, a]);
      await send('post', '/admin/schedule/days-off', { date: b }).expect(200);
      const after = await send('delete', `/admin/schedule/days-off/${b}`).expect(200);
      expect(after.body).toEqual({ dates: [a] });
      await send('delete', `/admin/schedule/days-off/${b}`).expect(200);
    });

    it('lists only days off from today on', async () => {
      await send('post', '/admin/schedule/days-off', { date: dateFromToday(-1) }).expect(200);
      await send('post', '/admin/schedule/days-off', { date: dateFromToday(0) }).expect(200);
      const res = await get('/admin/schedule/days-off').expect(200);
      expect(res.body).toEqual({ dates: [dateFromToday(0)] });
    });

    it('rejects an invalid date', async () => {
      await send('post', '/admin/schedule/days-off', { date: '2026-02-30' }).expect(400);
      await send('delete', '/admin/schedule/days-off/tomorrow').expect(400);
    });

    it('a day off overrides the working hours of that date', async () => {
      const schedule = app.get(ScheduleService);
      const monday = nextWeekday(1);
      expect(await schedule.workingIntervalsOn(monday)).toEqual([{ start: '09:00', end: '18:00' }]);
      await send('post', '/admin/schedule/days-off', { date: monday }).expect(200);
      expect(await schedule.workingIntervalsOn(monday)).toEqual([]);
      expect(await schedule.workingIntervalsOn(nextWeekday(7))).toEqual([]);
    });
  });

  describe('time blocks', () => {
    beforeEach(async () => {
      await pool.query('DELETE FROM time_blocks');
    });

    const create = async (startsAt: string, endsAt: string, comment?: string) => {
      const res = await send('post', '/admin/time-blocks', { startsAt, endsAt, comment }).expect(
        201,
      );
      return TimeBlockSchema.parse(res.body);
    };

    it('creates a block with version 1 and an empty default comment', async () => {
      const block = await create('2026-12-01T10:00:00+01:00', '2026-12-01T12:00:00+01:00');
      expect(block).toMatchObject({
        startsAt: '2026-12-01T09:00:00.000Z',
        endsAt: '2026-12-01T11:00:00.000Z',
        comment: '',
        version: 1,
      });
    });

    it('lists blocks overlapping the range, earliest first', async () => {
      const late = await create('2026-12-01T15:00:00Z', '2026-12-01T16:00:00Z');
      const early = await create('2026-11-30T23:00:00Z', '2026-12-01T01:00:00Z'); // crosses `from`
      await create('2026-12-02T00:00:00Z', '2026-12-02T01:00:00Z'); // starts exactly at `to`
      const res = await get(
        '/admin/time-blocks?from=2026-12-01T00:00:00Z&to=2026-12-02T00:00:00Z',
      ).expect(200);
      expect(TimeBlockListSchema.parse(res.body).items.map((b) => b.id)).toEqual([
        early.id,
        late.id,
      ]);
    });

    it('rejects a range longer than 62 days or a missing bound', async () => {
      await get('/admin/time-blocks?from=2026-12-01T00:00:00Z&to=2027-03-01T00:00:00Z').expect(400);
      await get('/admin/time-blocks?from=2026-12-01T00:00:00Z').expect(400);
    });

    it('updates with the current version and bumps it', async () => {
      const block = await create('2026-12-01T10:00:00Z', '2026-12-01T11:00:00Z');
      const res = await send('put', `/admin/time-blocks/${block.id}`, {
        startsAt: '2026-12-01T12:00:00Z',
        endsAt: '2026-12-01T13:00:00Z',
        comment: 'Dentist',
        version: 1,
      }).expect(200);
      expect(TimeBlockSchema.parse(res.body)).toMatchObject({ comment: 'Dentist', version: 2 });
    });

    it('rejects a stale version with 409 STALE_VERSION', async () => {
      const block = await create('2026-12-01T10:00:00Z', '2026-12-01T11:00:00Z');
      const body = { startsAt: block.startsAt, endsAt: block.endsAt, comment: 'x', version: 1 };
      await send('put', `/admin/time-blocks/${block.id}`, body).expect(200);
      const res = await send('put', `/admin/time-blocks/${block.id}`, body).expect(409);
      expect(ApiErrorSchema.parse(res.body).error.code).toBe('STALE_VERSION');
    });

    it('returns 404 for a missing block and deletes an existing one', async () => {
      const missing = '00000000-0000-4000-8000-000000000000';
      await send('put', `/admin/time-blocks/${missing}`, {
        startsAt: '2026-12-01T10:00:00Z',
        endsAt: '2026-12-01T11:00:00Z',
        version: 1,
      }).expect(404);
      const block = await create('2026-12-01T10:00:00Z', '2026-12-01T11:00:00Z');
      await send('delete', `/admin/time-blocks/${block.id}`).expect(204);
      await send('delete', `/admin/time-blocks/${block.id}`).expect(404);
    });

    it('rejects end before start', async () => {
      const res = await send('post', '/admin/time-blocks', {
        startsAt: '2026-12-01T11:00:00Z',
        endsAt: '2026-12-01T10:00:00Z',
      }).expect(400);
      expect(ApiErrorSchema.parse(res.body).error.fields?.[0]?.path).toBe('endsAt');
    });
  });
});
