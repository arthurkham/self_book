import { SalonSettingsSchema } from '@selfbook/contracts';
import { describe, expect, it } from 'vitest';

import {
  type BookingEmailData,
  guestBookingEmail,
  masterBookingEmail,
  rescheduledBookingEmail,
} from './booking-emails';

const ORIGIN = 'https://studio-anna.pl';
const salon = (overrides: object = {}) =>
  SalonSettingsSchema.parse({
    name: 'Studio Anna',
    phone: '+48500600700',
    address: { street: 'ul. Długa 1', postalCode: '31-001', city: 'Kraków' },
    ...overrides,
  });
const data = (overrides: Partial<BookingEmailData> = {}): BookingEmailData => ({
  publicId: 'AbCdEfGhIjKlMnOpQrStUv',
  version: 1,
  startsAt: new Date('2026-12-01T09:00:00Z'), // 10:00 in Warsaw
  endsAt: new Date('2026-12-01T10:30:00Z'),
  clientName: 'Anna <Nowak>',
  clientPhone: '+48501222333',
  clientEmail: 'anna@example.com',
  comment: 'Krótkie paznokcie',
  items: [
    {
      serviceName: { pl: 'Manicure hybrydowy', en: 'Gel manicure' },
      durationMin: 90,
      priceType: 'FROM',
      priceMinor: 12000,
    },
  ],
  ...overrides,
});
const plain = (s: string) => s.replace(/\u00a0/g, ' ');

describe('masterBookingEmail', () => {
  it('has the full booking with client data, in the admin language', () => {
    const email = masterBookingEmail(data(), salon({ adminLanguage: 'pl' }), ORIGIN);
    expect(email.subject).toBe('Nowa rezerwacja: Manicure hybrydowy, 1 grudnia 10:00');
    const text = plain(email.text);
    for (const line of [
      'Usługa: Manicure hybrydowy',
      'Data: wtorek, 1 grudnia 2026',
      'Godzina: 10:00–11:30',
      'Czas trwania: 1 h 30 min',
      'Cena: od 120 zł',
      'Klient: Anna <Nowak>',
      'Telefon: +48 501 222 333',
      'E-mail: anna@example.com',
      'Komentarz: Krótkie paznokcie',
      'Panel salonu: https://studio-anna.pl/admin',
    ]) {
      expect(text).toContain(line);
    }
  });

  it('switches to English and leaves out missing client fields', () => {
    const email = masterBookingEmail(
      data({ clientPhone: null, clientEmail: null, comment: '' }),
      salon({ adminLanguage: 'en' }),
      ORIGIN,
    );
    expect(email.subject).toBe('New booking: Gel manicure, 1 December 10:00');
    expect(email.text).not.toMatch(/Phone:|Email:|Comment:/);
  });

  it('escapes HTML', () => {
    const { html } = masterBookingEmail(data(), salon(), ORIGIN);
    expect(html).toContain('Anna &lt;Nowak&gt;');
    expect(html).not.toContain('<Nowak>');
  });
});

describe('guestBookingEmail', () => {
  it('confirms the booking in the landing language with salon contact and a link', () => {
    const email = guestBookingEmail(data(), salon({ landingLanguage: 'pl' }), ORIGIN);
    expect(email.subject).toBe('Potwierdzenie rezerwacji — Studio Anna');
    const text = plain(email.text);
    expect(text).toContain('Dzień dobry, Anna <Nowak>!');
    expect(text).toContain('Adres: Studio Anna, ul. Długa 1, 31-001 Kraków');
    expect(text).toContain('Aby odwołać lub przełożyć wizytę, zadzwoń: +48 500 600 700.');
    expect(text).toContain(`${ORIGIN}/booking/AbCdEfGhIjKlMnOpQrStUv`);
    expect(text).not.toContain('Krótkie paznokcie');
    expect(text).not.toContain('501 222 333');
  });

  it('attaches the same calendar entry as the confirmation page', () => {
    const { ics } = guestBookingEmail(data(), salon(), ORIGIN);
    const unfolded = ics.replace(/\r\n /g, '');
    expect(unfolded).toContain('UID:AbCdEfGhIjKlMnOpQrStUv@selfbook');
    expect(unfolded).toContain('DTSTART:20261201T090000Z');
    expect(unfolded).toContain('DTEND:20261201T103000Z');
    expect(unfolded).toContain('SUMMARY:Manicure hybrydowy — Studio Anna');
    expect(unfolded).not.toContain('SEQUENCE');
  });

  it('asks to contact the salon when it has no phone', () => {
    const email = guestBookingEmail(data(), salon({ phone: '', landingLanguage: 'en' }), ORIGIN);
    expect(email.text).toContain('To cancel or reschedule, contact the salon.');
    expect(email.subject).toBe('Booking confirmed — Studio Anna');
  });
});

describe('rescheduledBookingEmail', () => {
  const previous = {
    startsAt: new Date('2026-11-30T13:00:00Z'), // 14:00 in Warsaw
    endsAt: new Date('2026-11-30T14:30:00Z'),
  };

  it('shows the previous and the new time in the landing language', () => {
    const email = rescheduledBookingEmail(data({ version: 3 }), previous, salon(), ORIGIN);
    expect(email.subject).toBe('Zmiana terminu wizyty — Studio Anna');
    const text = plain(email.text);
    expect(text).toContain('Termin Twojej wizyty został zmieniony.');
    expect(text).toContain('Poprzedni termin: poniedziałek, 30 listopada 2026, 14:00–15:30');
    expect(text).toContain('Nowy termin: wtorek, 1 grudnia 2026, 10:00–11:30');
    expect(text).toContain(`${ORIGIN}/booking/AbCdEfGhIjKlMnOpQrStUv`);
    expect(text).not.toContain('Krótkie paznokcie');
  });

  it('warns that a Google Calendar entry added earlier is not updated', () => {
    const email = rescheduledBookingEmail(data({ version: 3 }), previous, salon(), ORIGIN);
    expect(plain(email.text)).toContain('usuń stary wpis');
  });

  it('attaches an .ics with the same UID and a higher SEQUENCE', () => {
    const { ics } = rescheduledBookingEmail(data({ version: 3 }), previous, salon(), ORIGIN);
    const unfolded = ics.replace(/\r\n /g, '');
    expect(unfolded).toContain('UID:AbCdEfGhIjKlMnOpQrStUv@selfbook');
    expect(unfolded).toContain('SEQUENCE:2');
    expect(unfolded).toContain('DTSTART:20261201T090000Z');
  });

  it('is in English for an English landing', () => {
    const email = rescheduledBookingEmail(
      data(),
      previous,
      salon({ landingLanguage: 'en' }),
      ORIGIN,
    );
    expect(email.subject).toBe('Appointment rescheduled — Studio Anna');
    expect(email.text).toContain('Previous time: ');
  });
});
