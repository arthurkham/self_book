import type { PublicOpeningHours } from '@selfbook/contracts';
import { describe, expect, it } from 'vitest';

import {
  groupLabel,
  groupOpeningHours,
  openingHoursSpecification,
  weekdayName,
} from './opening-hours';

const hours = (perDay: Record<number, [string, string] | null>): PublicOpeningHours => ({
  days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => {
    const h = perDay[weekday];
    return { weekday, intervals: h ? [{ start: h[0], end: h[1] }] : [] };
  }),
});

const WEEK = hours({
  1: ['09:00', '18:00'],
  2: ['09:00', '18:00'],
  3: ['09:00', '18:00'],
  4: ['09:00', '18:00'],
  5: ['09:00', '18:00'],
  6: ['10:00', '14:00'],
});

describe('weekdayName', () => {
  it('localizes and capitalizes ISO weekdays', () => {
    expect(weekdayName(1, 'pl')).toBe('Poniedziałek');
    expect(weekdayName(7, 'en')).toBe('Sunday');
  });
});

describe('groupOpeningHours', () => {
  it('groups consecutive days with the same hours', () => {
    expect(groupOpeningHours(WEEK)).toEqual([
      { from: 1, to: 5, hours: ['09:00–18:00'] },
      { from: 6, to: 6, hours: ['10:00–14:00'] },
      { from: 7, to: 7, hours: [] },
    ]);
  });

  it('does not join equal days separated by a different one', () => {
    const groups = groupOpeningHours(hours({ 1: ['09:00', '18:00'], 3: ['09:00', '18:00'] }));
    expect(groups.map((g) => [g.from, g.to])).toEqual([
      [1, 1],
      [2, 2],
      [3, 3],
      [4, 7],
    ]);
  });

  it('is empty when the salon never works', () => {
    expect(groupOpeningHours(hours({}))).toEqual([]);
  });

  it('labels a group with its first and last day', () => {
    expect(groupLabel({ from: 1, to: 5, hours: [] }, 'pl')).toBe('Poniedziałek – Piątek');
    expect(groupLabel({ from: 6, to: 6, hours: [] }, 'en')).toBe('Saturday');
  });
});

describe('openingHoursSpecification', () => {
  it('publishes working groups only, with 24:00 as 23:59', () => {
    const spec = openingHoursSpecification(
      hours({ 1: ['09:00', '18:00'], 2: ['09:00', '18:00'], 5: ['12:00', '24:00'] }),
    );
    expect(spec).toEqual([
      {
        '@type': 'OpeningHoursSpecification',
        dayOfWeek: ['https://schema.org/Monday', 'https://schema.org/Tuesday'],
        opens: '09:00',
        closes: '18:00',
      },
      {
        '@type': 'OpeningHoursSpecification',
        dayOfWeek: ['https://schema.org/Friday'],
        opens: '12:00',
        closes: '23:59',
      },
    ]);
  });
});
