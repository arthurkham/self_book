import { describe, expect, it } from 'vitest';

import {
  buildIcs,
  type CalendarEvent,
  escapeIcsText,
  foldIcsLine,
  googleCalendarUrl,
  icsDateTime,
} from '@selfbook/contracts';

const EVENT: CalendarEvent = {
  uid: 'abc@selfbook',
  startsAt: '2026-12-01T08:00:00.000Z',
  endsAt: '2026-12-01T09:00:00.000Z',
  title: 'Manicure — Salon Anna',
  location: 'ul. Długa 1, 31-001 Kraków',
  description: 'To cancel, call +48 500 600 700.\nhttps://salon.pl/booking/abc',
  url: 'https://salon.pl/booking/abc',
};

describe('icsDateTime', () => {
  it('formats a UTC instant', () => {
    expect(icsDateTime('2026-12-01T08:05:09.000Z')).toBe('20261201T080509Z');
    expect(icsDateTime('2026-12-01T09:05:09+01:00')).toBe('20261201T080509Z');
  });
});

describe('escapeIcsText', () => {
  it('escapes backslashes, separators and newlines', () => {
    expect(escapeIcsText('a\\b;c,d\ne\r\nf')).toBe('a\\\\b\\;c\\,d\\ne\\nf');
  });
});

describe('foldIcsLine', () => {
  const octets = (s: string) => new TextEncoder().encode(s).length;

  it('keeps short lines as they are', () => {
    expect(foldIcsLine('SUMMARY:short')).toBe('SUMMARY:short');
  });

  it('folds long lines at 75 octets without splitting multi-byte characters', () => {
    const folded = foldIcsLine(`DESCRIPTION:${'ł'.repeat(100)}`);
    const lines = folded.split('\r\n');
    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) expect(octets(line)).toBeLessThanOrEqual(75);
    expect(lines.slice(1).every((l) => l.startsWith(' '))).toBe(true);
    expect(lines.map((l, i) => (i === 0 ? l : l.slice(1))).join('')).toBe(
      `DESCRIPTION:${'ł'.repeat(100)}`,
    );
  });
});

describe('buildIcs', () => {
  it('builds a single-event calendar with CRLF line endings', () => {
    const ics = buildIcs(EVENT, new Date('2026-11-27T10:00:00Z'));
    expect(ics.endsWith('\r\n')).toBe(true);
    expect(ics.replace(/\r\n /g, '').split('\r\n')).toEqual([
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//selfbook//booking//EN',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      'BEGIN:VEVENT',
      'UID:abc@selfbook',
      'DTSTAMP:20261127T100000Z',
      'DTSTART:20261201T080000Z',
      'DTEND:20261201T090000Z',
      'SUMMARY:Manicure — Salon Anna',
      'LOCATION:ul. Długa 1\\, 31-001 Kraków',
      'DESCRIPTION:To cancel\\, call +48 500 600 700.\\nhttps://salon.pl/booking/abc',
      'URL:https://salon.pl/booking/abc',
      'END:VEVENT',
      'END:VCALENDAR',
      '',
    ]);
  });

  it('leaves out an empty location', () => {
    expect(buildIcs({ ...EVENT, location: '' })).not.toContain('LOCATION');
  });
});

describe('googleCalendarUrl', () => {
  it('prefills the event', () => {
    const url = new URL(googleCalendarUrl(EVENT));
    expect(url.origin + url.pathname).toBe('https://calendar.google.com/calendar/render');
    expect(url.searchParams.get('action')).toBe('TEMPLATE');
    expect(url.searchParams.get('text')).toBe(EVENT.title);
    expect(url.searchParams.get('dates')).toBe('20261201T080000Z/20261201T090000Z');
    expect(url.searchParams.get('location')).toBe(EVENT.location);
    expect(url.searchParams.get('details')).toBe(EVENT.description);
  });
});
