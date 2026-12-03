import { describe, expect, it } from 'vitest';

import { adminBookingWarnings, type AdminCheckInput } from './admin-checks';
import { localToEpoch } from './slots';

const TZ = 'Europe/Warsaw';
const DATE = '2030-03-05'; // a Tuesday
const t = (time: string, date = DATE) => localToEpoch(date, time, TZ);

function input(overrides: Partial<AdminCheckInput> = {}): AdminCheckInput {
  return {
    date: DATE,
    timeZone: TZ,
    weekdayIntervals: [{ start: '09:00', end: '17:00' }],
    isDayOff: false,
    blocks: [],
    startsAt: t('10:00'),
    endsAt: t('11:00'),
    blockedUntil: t('11:15'),
    now: t('08:00', '2030-03-01'),
    ...overrides,
  };
}

describe('adminBookingWarnings', () => {
  it('has no warnings inside working hours, in the future, without blocks', () => {
    expect(adminBookingWarnings(input())).toEqual([]);
  });

  it('ignores lead time, horizon and the slot grid', () => {
    const now = t('09:59');
    expect(
      adminBookingWarnings(
        input({ now, startsAt: t('10:10'), endsAt: t('11:10'), blockedUntil: t('11:25') }),
      ),
    ).toEqual([]);
    expect(adminBookingWarnings(input({ now: t('08:00', '2020-01-01') }))).toEqual([]);
  });

  it('warns when the service starts before opening or ends after closing', () => {
    expect(
      adminBookingWarnings(
        input({ startsAt: t('08:30'), endsAt: t('09:30'), blockedUntil: t('09:45') }),
      ),
    ).toEqual(['OUTSIDE_HOURS']);
    expect(
      adminBookingWarnings(
        input({ startsAt: t('16:30'), endsAt: t('17:30'), blockedUntil: t('17:45') }),
      ),
    ).toEqual(['OUTSIDE_HOURS']);
  });

  it('lets only the buffer run past closing', () => {
    expect(
      adminBookingWarnings(
        input({ startsAt: t('16:00'), endsAt: t('17:00'), blockedUntil: t('17:15') }),
      ),
    ).toEqual([]);
  });

  it('warns about a day off or a non-working weekday instead of the hours', () => {
    expect(adminBookingWarnings(input({ isDayOff: true }))).toEqual(['DAY_OFF']);
    expect(adminBookingWarnings(input({ weekdayIntervals: [] }))).toEqual(['DAY_OFF']);
  });

  it('warns about a time block overlapping the service or its buffer', () => {
    expect(
      adminBookingWarnings(input({ blocks: [{ start: t('10:30'), end: t('10:45') }] })),
    ).toEqual(['TIME_BLOCK']);
    expect(
      adminBookingWarnings(input({ blocks: [{ start: t('11:10'), end: t('12:00') }] })),
    ).toEqual(['TIME_BLOCK']);
    // Touching ranges do not overlap.
    expect(
      adminBookingWarnings(input({ blocks: [{ start: t('11:15'), end: t('12:00') }] })),
    ).toEqual([]);
  });

  it('warns about a start in the past', () => {
    expect(adminBookingWarnings(input({ now: t('10:01') }))).toEqual(['IN_PAST']);
    expect(adminBookingWarnings(input({ now: t('10:00') }))).toEqual([]);
  });

  it('lists every warning at once', () => {
    expect(
      adminBookingWarnings(
        input({
          isDayOff: true,
          blocks: [{ start: t('09:00'), end: t('12:00') }],
          now: t('12:00'),
        }),
      ),
    ).toEqual(['DAY_OFF', 'TIME_BLOCK', 'IN_PAST']);
  });
});
