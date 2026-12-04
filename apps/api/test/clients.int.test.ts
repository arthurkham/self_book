import type { INestApplication } from '@nestjs/common';
import {
  AdminBookingSchema,
  ApiErrorSchema,
  ClientCardSchema,
  ClientListSchema,
  ServiceSchema,
} from '@selfbook/contracts';
import { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { addDays, localToday, localToEpoch } from '../src/booking/slots';
import { escapeLike } from '../src/clients/clients.service';
import { createTestApp, TEST_ORIGIN } from './support/app';
import { loginCookie, TEST_ADMIN, TEST_ADMIN_ENV } from './support/auth';
import { migrateTestDatabase, startTestDatabase, type TestDatabase } from './support/database';

const TZ = 'Europe/Warsaw';

describe('clients', () => {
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
  const put = (path: string, body?: object) =>
    http().put(`/api${path}`).set('Origin', TEST_ORIGIN).set('Cookie', cookie).send(body);
  const at = (offset: number, time: string) =>
    new Date(localToEpoch(addDays(localToday(Date.now(), TZ), offset), time, TZ)).toISOString();
  const book = (name: string, phone: string, startsAt: string, email = '') =>
    http()
      .post('/api/booking')
      .set('Origin', TEST_ORIGIN)
      .set('X-Forwarded-For', `203.0.113.${++ip}`)
      .send({
        serviceId,
        startsAt,
        name,
        phone,
        email,
        privacyAccepted: true,
        privacyPolicyVersion: 'a1b2c3d4e5f6',
      });
  const clientId = async (phone: string) =>
    (await pool.query('SELECT id FROM clients WHERE phone = $1', [phone])).rows[0].id as string;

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
      bufferAfterMin: 0,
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

  describe('search', () => {
    beforeEach(async () => {
      await book('Anna Nowak', '+48600100200', at(3, '09:00')).expect(201);
      await book('Anna Nowak', '+48600100200', at(4, '09:00')).expect(201);
      await book('Zofia Łęcka', '+48700800900', at(3, '11:00')).expect(201);
      await book('barbara 100% Kowal_ska', '+48511222333', at(3, '13:00')).expect(201);
      // A past, a cancelled and a future visit for Anna.
      await pool.query(
        `UPDATE bookings SET starts_at = starts_at - interval '30 days', ends_at = ends_at - interval '30 days',
                blocked_until = blocked_until - interval '30 days'
          WHERE starts_at = $1`,
        [at(3, '09:00')],
      );
    });

    it('lists everyone A–Z with visit counts and dates', async () => {
      const res = await get('/admin/clients').expect(200);
      const list = ClientListSchema.parse(res.body);
      expect(list.items.map((c) => c.name)).toEqual([
        'Anna Nowak',
        'barbara 100% Kowal_ska',
        'Zofia Łęcka',
      ]);
      expect(list.hasMore).toBe(false);
      const anna = list.items[0]!;
      expect(anna).toMatchObject({ phone: '+48600100200', visitCount: 2, isBlocked: false });
      expect(anna.lastVisitAt).not.toBeNull();
      expect(anna.nextVisitAt).toBe(at(4, '09:00'));
    });

    it('finds by part of the name, case-insensitively, and by phone digits', async () => {
      const names = async (q: string) =>
        ClientListSchema.parse(
          (await get(`/admin/clients?q=${encodeURIComponent(q)}`).expect(200)).body,
        ).items.map((c) => c.name);
      expect(await names('nowak')).toEqual(['Anna Nowak']);
      expect(await names('ŁĘC')).toEqual(['Zofia Łęcka']);
      expect(await names('600 100')).toEqual(['Anna Nowak']);
      expect(await names('+48 700-800')).toEqual(['Zofia Łęcka']);
      // LIKE wildcards in the query are matched literally.
      expect(await names('0% K')).toEqual(['barbara 100% Kowal_ska']);
      expect(await names('l_s')).toEqual(['barbara 100% Kowal_ska']);
      expect(await names('nobody')).toEqual([]);
    });

    it('pages through results', async () => {
      const first = ClientListSchema.parse((await get('/admin/clients?limit=2').expect(200)).body);
      expect(first.items).toHaveLength(2);
      expect(first.hasMore).toBe(true);
      const second = ClientListSchema.parse(
        (await get('/admin/clients?limit=2&offset=2').expect(200)).body,
      );
      expect(second.items.map((c) => c.name)).toEqual(['Zofia Łęcka']);
      expect(second.hasMore).toBe(false);
    });

    it('validates the query', async () => {
      await get('/admin/clients?limit=0').expect(400);
      await get(`/admin/clients?q=${'x'.repeat(101)}`).expect(400);
    });
  });

  describe('client card', () => {
    it('shows the booking history, newest first, and the upcoming count', async () => {
      await book('Anna Nowak', '+48600100200', at(3, '09:00')).expect(201);
      await book('Anna Nowak', '+48600100200', at(5, '09:00')).expect(201);
      const id = await clientId('+48600100200');
      const res = await get(`/admin/clients/${id}`).expect(200);
      const card = ClientCardSchema.parse(res.body);
      expect(card).toMatchObject({
        name: 'Anna Nowak',
        phone: '+48600100200',
        block: null,
        upcomingCount: 2,
      });
      expect(card.bookings.map((b) => b.startsAt)).toEqual([at(5, '09:00'), at(3, '09:00')]);
      expect(card.bookings[0]).toMatchObject({
        status: 'CONFIRMED',
        online: true,
        serviceNames: [{ pl: 'Manicure', en: '' }],
      });
      await get('/admin/clients/00000000-0000-4000-8000-000000000000').expect(404);
    });
  });

  describe('blocking', () => {
    it('blocks with a reason; the guest then gets the neutral refusal, shown on the card', async () => {
      await book('Anna Nowak', '+48600100200', at(3, '09:00')).expect(201);
      const id = await clientId('+48600100200');

      const blocked = ClientCardSchema.parse(
        (
          await post(`/admin/clients/${id}/block`, { reason: 'Nie przychodzi na wizyty' }).expect(
            200,
          )
        ).body,
      );
      expect(blocked.block).toMatchObject({
        reason: 'Nie przychodzi na wizyty',
        blockedBy: TEST_ADMIN.email,
      });
      // Upcoming bookings are not touched.
      expect(blocked.upcomingCount).toBe(1);

      const refused = await book('Anna Nowak', '+48600100200', at(4, '09:00'));
      expect(refused.status).toBe(403);
      expect(refused.body.error.code).toBe('BOOKING_NOT_ALLOWED');

      const card = ClientCardSchema.parse((await get(`/admin/clients/${id}`).expect(200)).body);
      expect(card.rejections).toEqual([
        expect.objectContaining({
          reason: 'BLOCKED',
          requestedStartsAt: at(4, '09:00'),
          serviceName: { pl: 'Manicure', en: '' },
        }),
      ]);
      const list = ClientListSchema.parse((await get('/admin/clients').expect(200)).body);
      expect(list.items[0]?.isBlocked).toBe(true);
    });

    it('keeps the first reason when blocking again; unblocking clears it and allows booking', async () => {
      await book('Anna Nowak', '+48600100200', at(3, '09:00')).expect(201);
      const id = await clientId('+48600100200');
      await post(`/admin/clients/${id}/block`, { reason: 'Pierwszy powód' }).expect(200);
      const again = ClientCardSchema.parse(
        (await post(`/admin/clients/${id}/block`, { reason: 'Drugi' }).expect(200)).body,
      );
      expect(again.block?.reason).toBe('Pierwszy powód');

      const unblocked = ClientCardSchema.parse(
        (await post(`/admin/clients/${id}/unblock`).expect(200)).body,
      );
      expect(unblocked.block).toBeNull();
      await post(`/admin/clients/${id}/unblock`).expect(200);
      // One event per real change, with the client as target and never the reason.
      const audit = await pool.query(
        `SELECT event_type, target_type, details, u.email AS actor FROM audit_logs a
           JOIN users u ON u.id = a.user_id WHERE target_id = $1 ORDER BY occurred_at`,
        [id],
      );
      expect(audit.rows).toEqual(
        ['client.blocked', 'client.unblocked'].map((event_type) => ({
          event_type,
          target_type: 'client',
          details: {},
          actor: TEST_ADMIN.email,
        })),
      );
      const { rows } = await pool.query(
        'SELECT is_blocked, blocked_at, blocked_reason, blocked_by_user_id FROM clients WHERE id = $1',
        [id],
      );
      expect(rows[0]).toEqual({
        is_blocked: false,
        blocked_at: null,
        blocked_reason: null,
        blocked_by_user_id: null,
      });
      await book('Anna Nowak', '+48600100200', at(4, '09:00')).expect(201);
    });

    it('requires a reason and an existing client', async () => {
      await book('Anna Nowak', '+48600100200', at(3, '09:00')).expect(201);
      const id = await clientId('+48600100200');
      await post(`/admin/clients/${id}/block`, { reason: '   ' }).expect(400);
      await post(`/admin/clients/${id}/block`, {}).expect(400);
      await post('/admin/clients/00000000-0000-4000-8000-000000000000/block', {
        reason: 'x',
      }).expect(404);
      await post('/admin/clients/00000000-0000-4000-8000-000000000000/unblock').expect(404);
    });

    it('cannot store a block without a reason (database check)', async () => {
      await book('Anna Nowak', '+48600100200', at(3, '09:00')).expect(201);
      await expect(pool.query('UPDATE clients SET is_blocked = true')).rejects.toThrow(
        /clients_block_complete/,
      );
    });
  });

  it('requires a session', async () => {
    await http().get('/api/admin/clients').expect(401);
  });

  it('escapes LIKE wildcards', () => {
    expect(escapeLike('a%b_c\\d')).toBe('a\\%b\\_c\\\\d');
  });

  describe('edit (ticket 14a)', () => {
    it('changes name, phone and email; clears them when empty', async () => {
      await book('Anna Nowak', '+48600100200', at(3, '09:00')).expect(201);
      const id = await clientId('+48600100200');

      const res = await put(`/admin/clients/${id}`, {
        name: 'Anna Kowalska',
        phone: '700 800 901',
        email: 'Anna@Example.com',
      }).expect(200);
      expect(ClientCardSchema.parse(res.body)).toMatchObject({
        id,
        name: 'Anna Kowalska',
        phone: '+48700800901',
        email: 'anna@example.com',
      });

      const cleared = await put(`/admin/clients/${id}`, { name: 'Anna Kowalska' }).expect(200);
      expect(ClientCardSchema.parse(cleared.body)).toMatchObject({ phone: null, email: null });
    });

    it('keeps its own phone, refuses the phone of another client', async () => {
      await book('Anna Nowak', '+48600100200', at(3, '09:00')).expect(201);
      await book('Zofia Łęcka', '+48700800900', at(3, '11:00')).expect(201);
      const anna = await clientId('+48600100200');
      const zofia = await clientId('+48700800900');

      await put(`/admin/clients/${anna}`, { name: 'Anna', phone: '+48600100200' }).expect(200);
      const res = await put(`/admin/clients/${anna}`, {
        name: 'Anna',
        phone: '700800900',
      }).expect(409);
      expect(ApiErrorSchema.parse(res.body).error).toMatchObject({
        code: 'PHONE_TAKEN',
        details: { client: { id: zofia, name: 'Zofia Łęcka' } },
      });
    });

    it('renames future active bookings only; the booking card shows both names', async () => {
      await book('Kasia', '+48600100200', at(3, '09:00')).expect(201);
      await book('Kasia', '+48600100200', at(4, '09:00')).expect(201);
      await book('Kasia', '+48600100200', at(5, '09:00')).expect(201);
      const id = await clientId('+48600100200');
      const bookingAt = async (startsAt: string) =>
        (await pool.query('SELECT id FROM bookings WHERE starts_at = $1', [startsAt])).rows[0]
          .id as string;
      const past = await bookingAt(at(3, '09:00'));
      const cancelled = await bookingAt(at(4, '09:00'));
      const future = await bookingAt(at(5, '09:00'));
      await pool.query(
        `UPDATE bookings SET starts_at = starts_at - interval '30 days', ends_at = ends_at - interval '30 days',
                blocked_until = blocked_until - interval '30 days' WHERE id = $1`,
        [past],
      );
      await pool.query(
        `UPDATE bookings SET status = 'CANCELLED', cancelled_at = now() WHERE id = $1`,
        [cancelled],
      );

      await put(`/admin/clients/${id}`, {
        name: 'Katarzyna Nowak',
        phone: '+48600100200',
      }).expect(200);

      const { rows } = await pool.query('SELECT id, client_name FROM bookings');
      const names = Object.fromEntries(rows.map((r) => [r.id, r.client_name]));
      expect(names).toEqual({ [past]: 'Kasia', [cancelled]: 'Kasia', [future]: 'Katarzyna Nowak' });

      const card = AdminBookingSchema.parse(
        (await get(`/admin/bookings/${past}`).expect(200)).body,
      );
      expect(card.clientName).toBe('Kasia');
      expect(card.client.name).toBe('Katarzyna Nowak');
    });

    it('changes the email of future active bookings only when the email changes (ticket 15b)', async () => {
      await book('Kasia', '+48600100200', at(3, '09:00'), 'old@example.com').expect(201);
      await book('Kasia', '+48600100200', at(4, '09:00'), 'other@example.com').expect(201);
      await book('Kasia', '+48600100200', at(5, '09:00'), 'old@example.com').expect(201);
      const id = await clientId('+48600100200');
      const emails = async () =>
        (await pool.query('SELECT client_email FROM bookings ORDER BY starts_at')).rows.map(
          (r) => r.client_email,
        );
      const past = (
        await pool.query('SELECT id FROM bookings WHERE starts_at = $1', [at(3, '09:00')])
      ).rows[0].id as string;
      await pool.query(
        `UPDATE bookings SET starts_at = starts_at - interval '30 days', ends_at = ends_at - interval '30 days',
                blocked_until = blocked_until - interval '30 days' WHERE id = $1`,
        [past],
      );

      // Guest bookings leave the card without an email. Saving the card with the same (empty)
      // email, only a rename, leaves every email snapshot alone.
      await put(`/admin/clients/${id}`, { name: 'Katarzyna', phone: '+48600100200' }).expect(200);
      expect(await emails()).toEqual(['old@example.com', 'other@example.com', 'old@example.com']);

      await put(`/admin/clients/${id}`, {
        name: 'Katarzyna',
        phone: '+48600100200',
        email: 'new@example.com',
      }).expect(200);
      expect(await emails()).toEqual(['old@example.com', 'new@example.com', 'new@example.com']);

      const card = AdminBookingSchema.parse(
        (await get(`/admin/bookings/${past}`).expect(200)).body,
      );
      expect(card.clientEmail).toBe('old@example.com');
      expect(card.client.email).toBe('new@example.com');
    });

    it('validates input and answers 404 for an unknown client', async () => {
      await put('/admin/clients/00000000-0000-4000-8000-000000000000', { name: 'X' }).expect(404);
      await book('Anna Nowak', '+48600100200', at(3, '09:00')).expect(201);
      const id = await clientId('+48600100200');
      await put(`/admin/clients/${id}`, { name: '  ' }).expect(400);
      await put(`/admin/clients/${id}`, { name: 'A', phone: '123' }).expect(400);
      await put(`/admin/clients/${id}`, { name: 'A', email: 'nope' }).expect(400);
    });
  });
});
