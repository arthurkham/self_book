import { describe, expect, it } from 'vitest';

import {
  addMonths,
  defaultBlockRange,
  defaultBookingStart,
  instantToLocal,
  localDateOf,
  shiftDate,
  startOfWeek,
  viewTitle,
  visibleHours,
  zonedToInstant,
} from './dates';

describe('admin calendar dates', () => {
  it('shifts by the view period', () => {
    expect(shiftDate('day', '2026-12-31', 1)).toBe('2027-01-01');
    expect(shiftDate('week', '2026-12-01', -1)).toBe('2026-11-24');
    expect(shiftDate('month', '2026-12-15', 1)).toBe('2027-01-15');
  });

  it('clamps the day when moving by months', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2026-03-31', -1)).toBe('2026-02-28');
  });

  it('finds the Monday of a week', () => {
    expect(startOfWeek('2026-12-06')).toBe('2026-11-30'); // Sunday
    expect(startOfWeek('2026-11-30')).toBe('2026-11-30');
  });

  it('reads the local date of an instant in the salon timezone', () => {
    expect(localDateOf('2026-12-31T23:30:00Z', 'Europe/Warsaw')).toBe('2027-01-01');
  });

  it('builds toolbar titles', () => {
    expect(viewTitle('day', '2026-12-01', 'pl-PL')).toBe('wtorek, 1 grudnia');
    expect(viewTitle('month', '2026-12-01', 'en-GB')).toBe('December 2026');
    expect(viewTitle('week', '2026-12-02', 'en-GB')).toMatch(/30 Nov.*6 Dec 2026/);
  });

  it('derives the visible hours from working hours', () => {
    expect(
      visibleHours([
        { isWorking: true, start: '09:30', end: '17:00' },
        { isWorking: true, start: '10:00', end: '18:15' },
        { isWorking: false, start: '06:00', end: '23:00' },
      ]),
    ).toEqual({ slotMinTime: '08:00:00', slotMaxTime: '20:00:00' });
    expect(visibleHours([])).toEqual({ slotMinTime: '08:00:00', slotMaxTime: '20:00:00' });
    expect(visibleHours([{ isWorking: true, start: '00:00', end: '24:00' }])).toEqual({
      slotMinTime: '00:00:00',
      slotMaxTime: '24:00:00',
    });
  });

  it('converts salon-local times to UTC and back, across DST', () => {
    expect(zonedToInstant('2026-12-01', '09:00', 'Europe/Warsaw')).toBe('2026-12-01T08:00:00Z');
    expect(zonedToInstant('2026-07-01', '09:00', 'Europe/Warsaw')).toBe('2026-07-01T07:00:00Z');
    // 02:30 does not exist on 2026-03-29 in Warsaw: moved forward like the slot engine does.
    expect(zonedToInstant('2026-03-29', '02:30', 'Europe/Warsaw')).toBe('2026-03-29T01:30:00Z');
    expect(instantToLocal('2026-10-25T01:30:00Z', 'Europe/Warsaw')).toEqual({
      date: '2026-10-25',
      time: '02:30',
    });
    expect(instantToLocal('2026-12-31T23:15:00.000Z', 'Europe/Warsaw')).toEqual({
      date: '2027-01-01',
      time: '00:15',
    });
  });

  it('proposes a one-hour block: next full hour today, 09:00 on other days', () => {
    const now = new Date('2026-12-01T10:20:00Z'); // 11:20 in Warsaw
    expect(defaultBlockRange('2026-12-01', 'Europe/Warsaw', now)).toEqual({
      start: '2026-12-01T11:00:00Z',
      end: '2026-12-01T12:00:00.000Z',
    });
    expect(defaultBlockRange('2026-12-03', 'Europe/Warsaw', now)).toEqual({
      start: '2026-12-03T08:00:00Z',
      end: '2026-12-03T09:00:00.000Z',
    });
  });

  it('proposes a booking start: next 15 minutes today, working-day start on other days', () => {
    const now = new Date('2026-12-01T10:20:00Z'); // Tuesday 11:20 in Warsaw
    const days = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
      weekday,
      isWorking: weekday !== 7,
      start: weekday === 4 ? '10:30' : '09:00',
    }));
    expect(defaultBookingStart('2026-12-01', 'Europe/Warsaw', days, now)).toBe(
      '2026-12-01T10:30:00Z',
    );
    expect(
      defaultBookingStart('2026-12-01', 'Europe/Warsaw', days, new Date('2026-12-01T10:30:00Z')),
    ).toBe('2026-12-01T10:30:00Z');
    // Thursday starts at 10:30; Sunday is a day off → 09:00.
    expect(defaultBookingStart('2026-12-03', 'Europe/Warsaw', days, now)).toBe(
      '2026-12-03T09:30:00Z',
    );
    expect(defaultBookingStart('2026-12-06', 'Europe/Warsaw', days, now)).toBe(
      '2026-12-06T08:00:00Z',
    );
  });
});
