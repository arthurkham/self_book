import type { INestApplication } from '@nestjs/common';
import {
  type AdminCreateBookingInput,
  type CreateBookingRequestInput,
  ServiceSchema,
} from '@selfbook/contracts';
import { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { addDays, localToday, localToEpoch } from '../src/booking/slots';
import {
  BOOKING_EMAIL_QUEUES,
  BookingNotificationsService,
} from '../src/notifications/booking-notifications.service';
import { QueueService } from '../src/queue/queue.service';
import { createTestApp, TEST_ORIGIN } from './support/app';
import { loginCookie, TEST_ADMIN, TEST_ADMIN_ENV } from './support/auth';
import { migrateTestDatabase, startTestDatabase, type TestDatabase } from './support/database';
import { type FakeSmtp, recipient, startFakeSmtp } from './support/smtp';

const TZ = 'Europe/Warsaw';
const SALON = {
  name: 'Studio Anna',
  phone: '+48500600700',
  email: 'kontakt@studio-anna.pl',
  address: { street: 'ul. Długa 1', postalCode: '31-001', city: 'Kraków' },
  landingLanguage: 'pl',
  adminLanguage: 'en',
};

describe('booking notifications', () => {
  let db: TestDatabase;
  let pool: Pool;
  let smtp: FakeSmtp;
  let app: INestApplication;
  let cookie: string;
  let serviceId: string;
  let dayOffset = 3;
  let ipCounter = 0;

  const http = () => request(app.getHttpServer());
  const admin = (method: 'post' | 'put', path: string, body: object) =>
    http()[method](`/api${path}`).set('Origin', TEST_ORIGIN).set('Cookie', cookie).send(body);
  const at = (time: string) =>
    new Date(
      localToEpoch(addDays(localToday(Date.now(), TZ), dayOffset++), time, TZ),
    ).toISOString();
  const book = (overrides: Partial<CreateBookingRequestInput> = {}) =>
    http()
      .post('/api/booking')
      .set('Origin', TEST_ORIGIN)
      .set('X-Forwarded-For', `192.0.2.${++ipCounter}`)
      .send({
        serviceId,
        startsAt: at('10:00'),
        name: 'Anna Nowak',
        phone: `+4850${String(100_0000 + ipCounter)}`,
        privacyAccepted: true,
        privacyPolicyVersion: 'a1b2c3d4e5f6',
        ...overrides,
      });
  const adminBook = (overrides: Partial<AdminCreateBookingInput> = {}) =>
    admin('post', '/admin/bookings', {
      serviceId,
      startsAt: at('10:00'),
      client: { kind: 'new', name: 'Ewa Kowalska', email: 'ewa@example.com' },
      ...overrides,
    });
  const emailJobs = async () =>
    (
      await pool.query<{ n: number }>(
        'SELECT count(*)::int AS n FROM pgboss.job WHERE name = ANY($1)',
        [Object.values(BOOKING_EMAIL_QUEUES)],
      )
    ).rows[0]!.n;
  const putSettings = (extra: object = {}) =>
    admin('put', '/admin/salon-settings', { ...SALON, ...extra }).expect(200);

  beforeAll(async () => {
    db = await startTestDatabase();
    await migrateTestDatabase(db.url);
    pool = new Pool({ connectionString: db.url });
    smtp = await startFakeSmtp();
    app = await createTestApp(db.url, {
      env: {
        ...TEST_ADMIN_ENV,
        SMTP_HOST: '127.0.0.1',
        SMTP_PORT: String(smtp.port),
        MAIL_FROM: 'Studio Anna <no-reply@studio-anna.pl>',
        JOB_RETRY_DELAY_SECONDS: '1',
        JOB_POLL_SECONDS: '0.5',
      },
    });
    cookie = await loginCookie(app);
    await admin('put', '/admin/schedule/working-hours', {
      days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
        weekday,
        isWorking: true,
        start: '09:00',
        end: '17:00',
      })),
    }).expect(200);
    const res = await admin('post', '/admin/services', {
      name: { pl: 'Manicure hybrydowy', en: 'Gel manicure' },
      durationMin: 60,
      bufferAfterMin: 0,
      priceType: 'FIXED',
      priceMinor: 12000,
    }).expect(201);
    serviceId = ServiceSchema.parse(res.body).id;
    // The queue starts in the background; health turns ok once it runs and SMTP answers.
    await vi.waitFor(
      async () => {
        const health = await http().get('/api/health/system');
        expect(health.body).toEqual({ status: 'ok' });
      },
      { timeout: 20_000, interval: 200 },
    );
  });

  beforeEach(async () => {
    smtp.clear();
    await putSettings();
  });

  afterAll(async () => {
    await app?.close();
    await smtp?.close();
    await pool?.end();
    await db?.stop();
  });

  it('emails the master (login email by default) and the guest with an .ics', async () => {
    const res = await book({
      email: 'anna@example.com',
      comment: 'Krótkie paznokcie',
      startsAt: at('10:00'),
    }).expect(201);
    const publicId = res.body.publicId as string;

    const master = await smtp.waitFor((m) => recipient(m) === TEST_ADMIN.email);
    expect(master.subject).toMatch(/^New booking: Gel manicure, /);
    expect(master.text).toContain('Client: Anna Nowak');
    expect(master.text).toContain('anna@example.com');
    expect(master.text).toContain('Krótkie paznokcie');
    expect(master.text).toContain('http://localhost:8080/admin');

    const guest = await smtp.waitFor((m) => recipient(m) === 'anna@example.com');
    expect(guest.subject).toBe('Potwierdzenie rezerwacji — Studio Anna');
    expect(guest.replyTo?.value[0]?.address).toBe(SALON.email);
    expect(guest.text).toContain('Dzień dobry, Anna Nowak!');
    expect(guest.text).toContain('Manicure hybrydowy');
    expect(guest.text?.replace(/\u00a0/g, ' ')).toContain('120 zł');
    expect(guest.text).toContain('+48 500 600 700');
    expect(guest.text).toContain(`http://localhost:8080/booking/${publicId}`);
    expect(guest.text).not.toContain('Krótkie paznokcie');
    const ics = guest.attachments.find((a) => a.filename === 'booking.ics');
    expect(ics?.contentType).toBe('text/calendar');
    const content = ics!.content.toString('utf8');
    expect(content).toContain(`UID:${publicId}@selfbook`);
    expect(content).toContain('SUMMARY:Manicure hybrydowy — Studio Anna');
  });

  it('sends the master email to the separate notification address when enabled', async () => {
    await putSettings({
      notifications: { separateEmail: true, email: 'rezerwacje@studio-anna.pl' },
    });
    await book().expect(201);
    const master = await smtp.waitFor((m) => m.subject?.startsWith('New booking') ?? false);
    expect(recipient(master)).toBe('rezerwacje@studio-anna.pl');
  });

  it('requires the separate address when the option is on', async () => {
    const res = await admin('put', '/admin/salon-settings', {
      ...SALON,
      notifications: { separateEmail: true, email: '' },
    }).expect(400);
    expect(res.body.error.fields).toEqual([
      expect.objectContaining({ path: 'notifications.email' }),
    ]);
  });

  it('sends no guest email when the guest left no email', async () => {
    await book().expect(201);
    await smtp.waitFor((m) => recipient(m) === TEST_ADMIN.email);
    await new Promise((r) => setTimeout(r, 1_500));
    expect(smtp.messages).toHaveLength(1);
  });

  it('retries the email after an SMTP failure', async () => {
    smtp.failNext(2);
    await book().expect(201);
    const master = await smtp.waitFor((m) => recipient(m) === TEST_ADMIN.email, 20_000);
    expect(master.subject).toMatch(/^New booking/);
    expect(smtp.refused).toBe(2);
  });

  it('enqueues nothing when the booking transaction rolls back', async () => {
    const queue = app.get(QueueService);
    const original = queue.publishInTransaction.bind(queue);
    const spy = vi.spyOn(queue, 'publishInTransaction').mockImplementation(async (...args) => {
      await original(...args); // the job is inserted…
      throw new Error('boom'); // …then the transaction fails
    });
    try {
      const bookingCount = async () =>
        (await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM bookings')).rows[0]!.n;
      const [jobsBefore, bookingsBefore] = [await emailJobs(), await bookingCount()];
      await book({ email: 'anna@example.com' }).expect(500);
      expect(await emailJobs()).toBe(jobsBefore);
      expect(await bookingCount()).toBe(bookingsBefore);
    } finally {
      spy.mockRestore();
    }
    await new Promise((r) => setTimeout(r, 1_000));
    expect(smtp.messages).toHaveLength(0);
  });

  it('admin booking: emails only the client, and only when asked (ticket 14)', async () => {
    const res = await adminBook({ notifyClient: true }).expect(201);
    const guest = await smtp.waitFor((m) => recipient(m) === 'ewa@example.com');
    expect(guest.subject).toBe('Potwierdzenie rezerwacji — Studio Anna');
    expect(guest.text).toContain(`http://localhost:8080/booking/${res.body.publicId as string}`);

    await adminBook({
      notifyClient: false,
      client: { kind: 'new', name: 'Bez Potwierdzenia', email: 'quiet@example.com' },
    }).expect(201);
    await new Promise((r) => setTimeout(r, 1_500));
    expect(smtp.messages.map(recipient)).toEqual(['ewa@example.com']);
  });

  it('move: emails the client the new time only when asked (ticket 15)', async () => {
    const created = await adminBook({
      notifyClient: false,
      client: { kind: 'new', name: 'Przeniesiona', email: 'moved@example.com' },
    }).expect(201);
    const booking = created.body as { id: string; version: number };
    const newStart = at('15:00');

    await admin('post', `/admin/bookings/${booking.id}/move`, {
      startsAt: newStart,
      version: booking.version,
      notifyClient: true,
    }).expect(200);
    const mail = await smtp.waitFor((m) => recipient(m) === 'moved@example.com');
    expect(mail.subject).toBe('Zmiana terminu wizyty — Studio Anna');
    expect(mail.text).toContain('Poprzedni termin:');
    const ics = mail.attachments.find((a) => a.filename === 'booking.ics');
    expect(ics!.content.toString('utf8').replace(/\r\n /g, '')).toContain('SEQUENCE:1');

    await admin('post', `/admin/bookings/${booking.id}/move`, {
      startsAt: at('15:00'),
      version: booking.version + 1,
      notifyClient: false,
    }).expect(200);
    await new Promise((r) => setTimeout(r, 1_500));
    expect(smtp.messages.filter((m) => recipient(m) === 'moved@example.com')).toHaveLength(1);
  });

  it("a guest typing another client's phone cannot redirect that client's emails (ticket 15b)", async () => {
    const created = await adminBook({
      notifyClient: false,
      client: {
        kind: 'new',
        name: 'Ola Właścicielka',
        phone: '+48600100200',
        email: 'ola@example.com',
      },
    }).expect(201);
    const booking = created.body as { id: string; version: number };

    await book({ phone: '+48 600 100 200', name: 'Mallory', email: 'mallory@example.com' }).expect(
      201,
    );
    // Both emails of the guest booking arrive before the move, so none is mistaken for another.
    await smtp.waitFor((m) => recipient(m) === TEST_ADMIN.email);
    await smtp.waitFor((m) => recipient(m) === 'mallory@example.com');
    const card = await pool.query('SELECT email FROM clients WHERE phone = $1', ['+48600100200']);
    expect(card.rows).toEqual([{ email: 'ola@example.com' }]);

    await admin('post', `/admin/bookings/${booking.id}/move`, {
      startsAt: at('15:00'),
      version: booking.version,
      notifyClient: true,
    }).expect(200);
    const moved = await smtp.waitFor((m) => recipient(m) === 'ola@example.com');
    expect(moved.subject).toBe('Zmiana terminu wizyty — Studio Anna');
    await new Promise((r) => setTimeout(r, 1_500));
    // The guest got the confirmation of their own booking, nothing more.
    expect(smtp.messages.map(recipient).sort()).toEqual(
      [TEST_ADMIN.email, 'mallory@example.com', 'ola@example.com'].sort(),
    );
    const toMallory = smtp.messages.filter((m) => recipient(m) === 'mallory@example.com');
    expect(toMallory.map((m) => m.subject)).toEqual(['Potwierdzenie rezerwacji — Studio Anna']);
  });

  it('an admin booking for a card a guest created sends nothing to the guest address (ticket 15b)', async () => {
    await book({ phone: '+48 600 300 400', name: 'Mallory', email: 'mallory@example.com' }).expect(
      201,
    );
    await smtp.waitFor((m) => recipient(m) === TEST_ADMIN.email);
    await smtp.waitFor((m) => recipient(m) === 'mallory@example.com');
    const { rows } = await pool.query<{ id: string; email: string | null }>(
      'SELECT id, email FROM clients WHERE phone = $1',
      ['+48600300400'],
    );
    expect(rows[0]!.email).toBeNull();

    const res = await adminBook({
      notifyClient: true,
      client: { kind: 'existing', id: rows[0]!.id },
    }).expect(201);
    expect((res.body as { clientEmail: string | null }).clientEmail).toBeNull();
    await new Promise((r) => setTimeout(r, 1_500));
    expect(smtp.messages.filter((m) => recipient(m) === 'mallory@example.com')).toHaveLength(1);
  });

  it('skips a cancelled booking and a superseded move when the job runs late (ticket 15b)', async () => {
    const notifications = app.get(BookingNotificationsService);
    const cancelled = (
      await adminBook({
        notifyClient: false,
        client: { kind: 'new', name: 'Odwołana', email: 'late@example.com' },
      }).expect(201)
    ).body as { id: string };
    await pool.query(
      `UPDATE bookings SET status = 'CANCELLED', cancelled_at = now() WHERE id = $1`,
      [cancelled.id],
    );
    // As if the jobs were still waiting for an SMTP retry when the admin cancelled.
    await notifications.sendGuestEmail(cancelled.id);
    await notifications.sendMasterEmail(cancelled.id);

    const created = (
      await adminBook({
        notifyClient: false,
        client: { kind: 'new', name: 'Dwa Razy', email: 'twice@example.com' },
      }).expect(201)
    ).body as { id: string; version: number; startsAt: string; endsAt: string };
    for (const [i, time] of ['13:00', '14:00'].entries()) {
      await admin('post', `/admin/bookings/${created.id}/move`, {
        startsAt: at(time),
        version: created.version + i,
        notifyClient: false,
      }).expect(200);
    }
    const event = {
      bookingId: created.id,
      previousStartsAt: created.startsAt,
      previousEndsAt: created.endsAt,
      notifyGuest: true,
    };
    await notifications.sendRescheduledEmail({ ...event, version: created.version + 1 });
    await notifications.sendRescheduledEmail({ ...event, version: created.version + 2 });

    await smtp.waitFor((m) => recipient(m) === 'twice@example.com');
    await new Promise((r) => setTimeout(r, 1_000));
    expect(smtp.messages.map(recipient)).toEqual(['twice@example.com']);
  });
});
