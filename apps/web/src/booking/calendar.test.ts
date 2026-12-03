import { describe, expect, it } from 'vitest';

import { addMonths, formatLocalDate, monthGrid, todayIn, weekdayHeaders } from './calendar';

describe('monthGrid', () => {
  it('starts on Monday and pads with nulls', () => {
    // December 2026 starts on a Tuesday and ends on a Thursday.
    const weeks = monthGrid('2026-12');
    expect(weeks).toHaveLength(5);
    expect(weeks[0]).toEqual([
      null,
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
      '2026-12-04',
      '2026-12-05',
      '2026-12-06',
    ]);
    expect(weeks[4]).toEqual([
      '2026-12-28',
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
      null,
      null,
      null,
    ]);
  });

  it('handles a month starting on Monday and leap years', () => {
    expect(monthGrid('2027-02')[0]?.[0]).toBe('2027-02-01');
    expect(monthGrid('2028-02').flat().filter(Boolean)).toHaveLength(29);
  });
});

describe('addMonths', () => {
  it('crosses year boundaries', () => {
    expect(addMonths('2026-12', 1)).toBe('2027-01');
    expect(addMonths('2027-01', -1)).toBe('2026-12');
  });
});

describe('dates in the salon timezone', () => {
  it('computes today in the given timezone', () => {
    expect(todayIn('Europe/Warsaw', new Date('2026-12-31T23:30:00Z'))).toBe('2027-01-01');
  });

  it('formats a local date without shifting the day', () => {
    expect(formatLocalDate('2026-12-24', 'pl', { day: 'numeric', month: 'long' })).toBe(
      '24 grudnia',
    );
  });

  it('lists weekday headers Monday first', () => {
    expect(weekdayHeaders('en')).toEqual(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']);
  });
});
