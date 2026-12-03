import { describe, expect, it } from 'vitest';

import {
  defaultIntervalRows,
  fromDbTime,
  todayIn,
  toIntervalRows,
  toOpeningHours,
  toWorkingHours,
  weekdayOf,
  workingIntervalsFor,
} from './working-hours';

const WEEKDAYS_9_18 = defaultIntervalRows();

describe('weekdayOf', () => {
  it('returns ISO weekdays (Monday = 1, Sunday = 7)', () => {
    expect(weekdayOf('2026-11-23')).toBe(1);
    expect(weekdayOf('2026-11-28')).toBe(6);
    expect(weekdayOf('2026-11-29')).toBe(7);
  });
});

describe('todayIn', () => {
  it('uses the salon timezone, not UTC', () => {
    // 23:30 UTC on 31 Dec is already 1 Jan in Warsaw (UTC+1).
    const now = new Date('2026-12-31T23:30:00Z');
    expect(todayIn('Europe/Warsaw', now)).toBe('2027-01-01');
    expect(todayIn('UTC', now)).toBe('2026-12-31');
  });
});

describe('fromDbTime', () => {
  it('drops the seconds of a Postgres time', () => {
    expect(fromDbTime('09:30:00')).toBe('09:30');
    expect(fromDbTime('24:00:00')).toBe('24:00');
  });
});

describe('working hours ↔ stored intervals', () => {
  it('fills a day off with the default hours and isWorking = false', () => {
    const { days } = toWorkingHours(WEEKDAYS_9_18);
    expect(days).toHaveLength(7);
    expect(days[0]).toEqual({ weekday: 1, isWorking: true, start: '09:00', end: '18:00' });
    expect(days[6]).toEqual({ weekday: 7, isWorking: false, start: '09:00', end: '18:00' });
  });

  it('stores only working days', () => {
    const hours = toWorkingHours([{ weekday: 6, start: '10:00', end: '15:00' }]);
    expect(toIntervalRows(hours)).toEqual([{ weekday: 6, start: '10:00', end: '15:00' }]);
  });

  it('lists every weekday on the landing, closed days with no intervals', () => {
    const { days } = toOpeningHours(WEEKDAYS_9_18);
    expect(days.map((d) => d.intervals.length)).toEqual([1, 1, 1, 1, 1, 0, 0]);
  });
});

describe('workingIntervalsFor', () => {
  it('returns the weekday hours', () => {
    expect(workingIntervalsFor('2026-11-23', WEEKDAYS_9_18, new Set())).toEqual([
      { start: '09:00', end: '18:00' },
    ]);
  });

  it('returns nothing on a weekday without hours', () => {
    expect(workingIntervalsFor('2026-11-29', WEEKDAYS_9_18, new Set())).toEqual([]);
  });

  it('a day off closes an otherwise working day', () => {
    expect(workingIntervalsFor('2026-11-23', WEEKDAYS_9_18, new Set(['2026-11-23']))).toEqual([]);
  });

  it('returns intervals sorted by start (ready for breaks later)', () => {
    const rows = [
      { weekday: 1, start: '14:00', end: '18:00' },
      { weekday: 1, start: '09:00', end: '13:00' },
    ];
    expect(workingIntervalsFor('2026-11-23', rows, new Set()).map((i) => i.start)).toEqual([
      '09:00',
      '14:00',
    ]);
  });
});
