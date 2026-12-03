import {
  buildIcs,
  type CalendarEvent,
  formatDuration,
  formatPhoneInternational,
  formatServicePrice,
  INTL_LOCALE,
  type Locale,
  type PriceType,
  type SalonSettings,
} from '@selfbook/contracts';

// Booking notification emails (spec §5.5): pure functions, so content is unit-tested.
// The master's email is in the admin language, the guest's in the landing language.

export interface BookingEmailData {
  publicId: string;
  /** Booking version: the `.ics` `SEQUENCE` is `version - 1` (ticket 15). */
  version: number;
  startsAt: Date;
  endsAt: Date;
  clientName: string;
  clientPhone: string | null;
  clientEmail: string | null;
  comment: string;
  items: {
    serviceName: { pl: string; en: string };
    durationMin: number;
    priceType: PriceType;
    priceMinor: number | null;
  }[];
}

export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
}

const MESSAGES = {
  pl: {
    service: 'Usługa',
    date: 'Data',
    time: 'Godzina',
    duration: 'Czas trwania',
    price: 'Cena',
    client: 'Klient',
    phone: 'Telefon',
    email: 'E-mail',
    comment: 'Komentarz',
    address: 'Adres',
    salonPhone: 'Telefon salonu',
    priceFrom: (price: string) => `od ${price}`,
    priceOnRequest: 'Cena do ustalenia',
    masterSubject: (service: string, when: string) => `Nowa rezerwacja: ${service}, ${when}`,
    masterIntro: 'Nowa rezerwacja online:',
    masterOpen: 'Panel salonu:',
    guestSubject: (salon: string) =>
      salon ? `Potwierdzenie rezerwacji — ${salon}` : 'Potwierdzenie rezerwacji',
    guestGreeting: (name: string) => `Dzień dobry, ${name}!`,
    guestIntro: 'Twoja wizyta została zarezerwowana:',
    guestDetails: 'Szczegóły wizyty i dodanie do kalendarza:',
    guestAttachment: 'W załączniku plik .ics, który możesz dodać do swojego kalendarza.',
    callToChange: (phone: string) => `Aby odwołać lub przełożyć wizytę, zadzwoń: ${phone}.`,
    contactToChange: 'Aby odwołać lub przełożyć wizytę, skontaktuj się z salonem.',
    movedSubject: (salon: string) =>
      salon ? `Zmiana terminu wizyty — ${salon}` : 'Zmiana terminu wizyty',
    movedIntro: 'Termin Twojej wizyty został zmieniony.',
    movedWas: 'Poprzedni termin',
    movedNow: 'Nowy termin',
    movedAttachment:
      'W załączniku zaktualizowany plik .ics — otwórz go, aby zmienić termin w kalendarzu.',
    movedGoogleHint:
      'Jeśli wizyta była już w Twoim Kalendarzu Google, usuń stary wpis — Google nie zmienia go automatycznie.',
  },
  en: {
    service: 'Service',
    date: 'Date',
    time: 'Time',
    duration: 'Duration',
    price: 'Price',
    client: 'Client',
    phone: 'Phone',
    email: 'Email',
    comment: 'Comment',
    address: 'Address',
    salonPhone: 'Salon phone',
    priceFrom: (price: string) => `from ${price}`,
    priceOnRequest: 'Price on request',
    masterSubject: (service: string, when: string) => `New booking: ${service}, ${when}`,
    masterIntro: 'New online booking:',
    masterOpen: 'Salon admin:',
    guestSubject: (salon: string) => (salon ? `Booking confirmed — ${salon}` : 'Booking confirmed'),
    guestGreeting: (name: string) => `Hello ${name},`,
    guestIntro: 'Your appointment is booked:',
    guestDetails: 'Appointment details and add to calendar:',
    guestAttachment: 'The attached .ics file adds the appointment to your calendar.',
    callToChange: (phone: string) => `To cancel or reschedule, call ${phone}.`,
    contactToChange: 'To cancel or reschedule, contact the salon.',
    movedSubject: (salon: string) =>
      salon ? `Appointment rescheduled — ${salon}` : 'Appointment rescheduled',
    movedIntro: 'Your appointment has been moved to a new time.',
    movedWas: 'Previous time',
    movedNow: 'New time',
    movedAttachment: 'The attached updated .ics file moves the appointment in your calendar.',
    movedGoogleHint:
      'If the appointment is already in your Google Calendar, delete the old entry: Google does not update it automatically.',
  },
} satisfies Record<Locale, unknown>;

const escapeHtml = (value: string) =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

function formatIn(
  date: Date,
  locale: Locale,
  timeZone: string,
  options: Intl.DateTimeFormatOptions,
) {
  return new Intl.DateTimeFormat(INTL_LOCALE[locale], { ...options, timeZone }).format(date);
}

const longDate = (d: Date, l: Locale, tz: string) =>
  formatIn(d, l, tz, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const clock = (d: Date, l: Locale, tz: string) =>
  formatIn(d, l, tz, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

function serviceTitle(data: BookingEmailData, locale: Locale): string {
  return data.items.map((i) => i.serviceName[locale] || i.serviceName.pl).join(', ');
}

function addressLine(salon: SalonSettings): string {
  const { street, postalCode, city } = salon.address;
  return [street, [postalCode, city].filter(Boolean).join(' ')].filter(Boolean).join(', ');
}

/** Rows shared by both emails: what, when, how long, how much. */
function bookingRows(data: BookingEmailData, salon: SalonSettings, locale: Locale) {
  const m = MESSAGES[locale];
  const tz = salon.timezone;
  const price = data.items
    .map((i) =>
      formatServicePrice(i, salon.currency, locale, {
        from: m.priceFrom,
        onRequest: m.priceOnRequest,
      }),
    )
    .join(' + ');
  return [
    [m.service, serviceTitle(data, locale)],
    [m.date, longDate(data.startsAt, locale, tz)],
    [m.time, `${clock(data.startsAt, locale, tz)}–${clock(data.endsAt, locale, tz)}`],
    [m.duration, formatDuration(data.items.reduce((sum, i) => sum + i.durationMin, 0))],
    [m.price, price],
  ] as [string, string][];
}

function render(
  subject: string,
  before: string[],
  rows: [string, string][],
  after: string[],
): RenderedEmail {
  const text = [...before, '', ...rows.map(([k, v]) => `${k}: ${v}`), '', ...after]
    .join('\n')
    .trim();
  const paragraph = (line: string) =>
    `<p style="margin:0 0 12px">${escapeHtml(line).replace(/(https?:\/\/\S+)/g, '<a href="$1">$1</a>')}</p>`;
  const table = rows
    .map(
      ([k, v]) =>
        `<tr><td style="padding:4px 16px 4px 0;color:#666;vertical-align:top">${escapeHtml(k)}</td>` +
        `<td style="padding:4px 0;font-weight:600;white-space:pre-line">${escapeHtml(v)}</td></tr>`,
    )
    .join('');
  const html =
    `<!doctype html><html><body style="font-family:Arial,Helvetica,sans-serif;font-size:15px;color:#222;line-height:1.5">` +
    before.map(paragraph).join('') +
    `<table style="border-collapse:collapse;margin:0 0 16px">${table}</table>` +
    after.filter(Boolean).map(paragraph).join('') +
    `</body></html>`;
  return { subject, text, html };
}

/** Full booking details for the master or the salon mailbox, including client data. */
export function masterBookingEmail(
  data: BookingEmailData,
  salon: SalonSettings,
  appOrigin: string,
): RenderedEmail {
  const locale = salon.adminLanguage;
  const m = MESSAGES[locale];
  const tz = salon.timezone;
  const when = `${formatIn(data.startsAt, locale, tz, { day: 'numeric', month: 'long' })} ${clock(data.startsAt, locale, tz)}`;
  const rows = bookingRows(data, salon, locale);
  rows.push([m.client, data.clientName]);
  if (data.clientPhone) rows.push([m.phone, formatPhoneInternational(data.clientPhone)]);
  if (data.clientEmail) rows.push([m.email, data.clientEmail]);
  if (data.comment) rows.push([m.comment, data.comment]);
  return render(m.masterSubject(serviceTitle(data, locale), when), [m.masterIntro], rows, [
    `${m.masterOpen} ${appOrigin}/admin`,
  ]);
}

/** What every guest email shares: rows, contact line, link and the calendar entry. */
function guestParts(data: BookingEmailData, salon: SalonSettings, appOrigin: string) {
  const locale = salon.landingLanguage;
  const m = MESSAGES[locale];
  const url = `${appOrigin}/booking/${data.publicId}`;
  const phone = salon.phone ? formatPhoneInternational(salon.phone) : '';
  const change = phone ? m.callToChange(phone) : m.contactToChange;
  const address = addressLine(salon);

  const rows = bookingRows(data, salon, locale);
  if (address) rows.push([m.address, [salon.name, address].filter(Boolean).join(', ')]);
  if (phone) rows.push([m.salonPhone, phone]);

  // Same UID for the whole life of the booking; SEQUENCE grows with every change, so calendar
  // apps update the event after a move instead of adding a second one.
  const event: CalendarEvent = {
    uid: `${data.publicId}@selfbook`,
    startsAt: data.startsAt.toISOString(),
    endsAt: data.endsAt.toISOString(),
    title: [serviceTitle(data, locale), salon.name].filter(Boolean).join(' — '),
    location: [salon.name, address].filter(Boolean).join(', '),
    description: [change, url].join('\n'),
    url,
    sequence: data.version - 1,
  };
  return { locale, m, url, change, rows, ics: buildIcs(event) };
}

/** Confirmation for the guest, with the same calendar entry as the confirmation page. */
export function guestBookingEmail(
  data: BookingEmailData,
  salon: SalonSettings,
  appOrigin: string,
): RenderedEmail & { ics: string } {
  const { m, url, change, rows, ics } = guestParts(data, salon, appOrigin);
  return {
    ...render(m.guestSubject(salon.name), [m.guestGreeting(data.clientName), m.guestIntro], rows, [
      change,
      `${m.guestDetails} ${url}`,
      m.guestAttachment,
    ]),
    ics,
  };
}

/** The booking was moved (ticket 15): previous and new time, updated calendar entry. */
export function rescheduledBookingEmail(
  data: BookingEmailData,
  previous: { startsAt: Date; endsAt: Date },
  salon: SalonSettings,
  appOrigin: string,
): RenderedEmail & { ics: string } {
  const { locale, m, url, change, rows, ics } = guestParts(data, salon, appOrigin);
  const tz = salon.timezone;
  const when = (start: Date, end: Date) =>
    `${longDate(start, locale, tz)}, ${clock(start, locale, tz)}–${clock(end, locale, tz)}`;
  return {
    ...render(
      m.movedSubject(salon.name),
      [m.guestGreeting(data.clientName), m.movedIntro],
      [
        [m.movedWas, when(previous.startsAt, previous.endsAt)],
        [m.movedNow, when(data.startsAt, data.endsAt)],
        ...rows,
      ],
      // A Google Calendar entry added from the confirmation page cannot be updated by us.
      [change, `${m.guestDetails} ${url}`, m.movedAttachment, m.movedGoogleHint],
    ),
    ics,
  };
}
