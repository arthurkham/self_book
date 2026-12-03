import type { SlotRules } from '@selfbook/contracts';
import { describe, expect, it } from 'vitest';

import {
  computeSlots,
  epochToLocalTime,
  lastBookableDate,
  localToday,
  localToEpoch,
  type SlotInput,
} from './slots';

const TZ = 'Europe/Warsaw';
const RULES: SlotRules = {
  slotStepMin: 15,
  minLeadTimeMin: 0,
  horizonDays: 60,
  allowBufferPastClosing: false,
};
const at = (iso: string) => Date.parse(iso);

/** Defaults: Tuesday 2026-12-01, 09:00–12:00, 60 min + 0 buffer, "now" a week earlier. */
const input = (overrides: Partial<SlotInput> = {}): SlotInput => ({
  date: '2026-12-01',
  timeZone: TZ,
  intervals: [{ start: '09:00', end: '12:00' }],
  busy: [],
  durationMin: 60,
  bufferAfterMin: 0,
  rules: RULES,
  now: at('2026-11-24T08:00:00Z'),
  ...overrides,
});
const times = (o: Partial<SlotInput> = {}) => computeSlots(input(o)).map((s) => s.time);

describe('time conversion', () => {
  it('converts local salon time to UTC (winter +01:00, summer +02:00)', () => {
    expect(new Date(localToEpoch('2026-12-01', '09:00', TZ)).toISOString()).toBe(
      '2026-12-01T08:00:00.000Z',
    );
    expect(new Date(localToEpoch('2026-07-01', '09:00', TZ)).toISOString()).toBe(
      '2026-07-01T07:00:00.000Z',
    );
  });

  it('treats 24:00 as the next midnight', () => {
    expect(localToEpoch('2026-12-01', '24:00', TZ)).toBe(localToEpoch('2026-12-02', '00:00', TZ));
  });

  it('formats an instant as local HH:MM', () => {
    expect(epochToLocalTime(at('2026-12-01T08:15:00Z'), TZ)).toBe('09:15');
  });

  it('computes today and the horizon in the salon timezone', () => {
    const now = at('2026-12-31T23:30:00Z'); // already 1 January in Warsaw
    expect(localToday(now, TZ)).toBe('2027-01-01');
    expect(lastBookableDate(now, TZ, 60)).toBe('2027-03-02');
  });
});

describe('computeSlots', () => {
  it('builds a grid from the interval start; the service must end by closing', () => {
    expect(times()).toEqual([
      '09:00',
      '09:15',
      '09:30',
      '09:45',
      '10:00',
      '10:15',
      '10:30',
      '10:45',
      '11:00',
    ]);
  });

  it('returns UTC instants alongside the local time', () => {
    expect(computeSlots(input())[0]).toEqual({
      startsAt: '2026-12-01T08:00:00.000Z',
      time: '09:00',
    });
  });

  it('uses the salon slot step', () => {
    expect(times({ rules: { ...RULES, slotStepMin: 60 } })).toEqual(['09:00', '10:00', '11:00']);
  });

  it('starts the grid at an off-grid opening time', () => {
    expect(times({ intervals: [{ start: '09:10', end: '11:00' }] })).toEqual([
      '09:10',
      '09:25',
      '09:40',
      '09:55',
    ]);
  });

  it('returns nothing without working intervals (day off or closed weekday)', () => {
    expect(times({ intervals: [] })).toEqual([]);
  });

  describe('buffer after the service', () => {
    it('must also end by closing by default', () => {
      expect(times({ bufferAfterMin: 30 }).at(-1)).toBe('10:30');
    });

    it('may run past closing with allowBufferPastClosing', () => {
      const rules = { ...RULES, allowBufferPastClosing: true };
      expect(times({ bufferAfterMin: 30, rules }).at(-1)).toBe('11:00');
    });

    it('may not overlap a busy range even past closing', () => {
      const rules = { ...RULES, allowBufferPastClosing: true };
      const busy = [{ start: at('2026-12-01T11:00:00Z'), end: at('2026-12-01T12:00:00Z') }]; // 12:00–13:00
      expect(times({ bufferAfterMin: 30, rules, busy }).at(-1)).toBe('10:30');
    });
  });

  describe('busy ranges (time blocks, bookings)', () => {
    const block = { start: at('2026-12-01T09:00:00Z'), end: at('2026-12-01T09:30:00Z') }; // 10:00–10:30

    it('removes every slot whose service would overlap the block', () => {
      expect(times({ busy: [block] })).toEqual(['09:00', '10:30', '10:45', '11:00']);
    });

    it('keeps the buffer clear of the block', () => {
      expect(times({ busy: [block], bufferAfterMin: 15 })).toEqual(['10:30', '10:45']);
    });

    it('allows a slot that ends exactly when the block starts', () => {
      expect(times({ busy: [block] })).toContain('09:00');
    });

    it('ignores ranges on other days', () => {
      const other = { start: at('2026-12-02T08:00:00Z'), end: at('2026-12-02T16:00:00Z') };
      expect(times({ busy: [other] })).toHaveLength(9);
    });
  });

  describe('minimum lead time', () => {
    it('drops slots earlier than now + lead time', () => {
      const now = at('2026-12-01T07:00:00Z'); // 08:00 local
      expect(times({ now, rules: { ...RULES, minLeadTimeMin: 120 } })[0]).toBe('10:00');
    });

    it('keeps a slot exactly at now + lead time', () => {
      const now = at('2026-12-01T07:15:00Z'); // 08:15 local, +2 h = 10:15
      expect(times({ now, rules: { ...RULES, minLeadTimeMin: 120 } })[0]).toBe('10:15');
    });

    it('drops past slots of today even without a lead time', () => {
      const now = at('2026-12-01T09:20:00Z'); // 10:20 local
      expect(times({ now })[0]).toBe('10:30');
    });
  });

  describe('booking horizon', () => {
    const now = at('2026-11-01T10:00:00Z');

    it('includes the last bookable date', () => {
      expect(times({ now, date: '2026-12-31', rules: { ...RULES, horizonDays: 60 } })).not.toEqual(
        [],
      );
    });

    it('excludes dates after the horizon', () => {
      expect(times({ now, date: '2027-01-01', rules: { ...RULES, horizonDays: 60 } })).toEqual([]);
    });

    it('excludes past dates', () => {
      expect(times({ now: at('2026-12-02T10:00:00Z') })).toEqual([]);
    });
  });

  describe('DST transitions in the salon timezone', () => {
    // 2026-03-29: 02:00 → 03:00 (spring forward); 2026-10-25: 03:00 → 02:00 (fall back).
    it('keeps local times on the spring-forward day', () => {
      const slots = computeSlots(
        input({ date: '2026-03-29', now: at('2026-03-01T00:00:00Z'), rules: RULES }),
      );
      expect(slots[0]).toEqual({ startsAt: '2026-03-29T07:00:00.000Z', time: '09:00' });
      expect(slots.map((s) => s.time).at(-1)).toBe('11:00');
    });

    it('keeps local times on the fall-back day', () => {
      const slots = computeSlots(
        input({ date: '2026-10-25', now: at('2026-10-01T00:00:00Z'), rules: RULES }),
      );
      expect(slots[0]).toEqual({ startsAt: '2026-10-25T08:00:00.000Z', time: '09:00' });
      expect(slots).toHaveLength(9);
    });

    it('handles an interval spanning the spring-forward gap', () => {
      // 01:00–05:00 local is only 3 real hours that night.
      const slots = computeSlots(
        input({
          date: '2026-03-29',
          now: at('2026-03-01T00:00:00Z'),
          intervals: [{ start: '01:00', end: '05:00' }],
          rules: { ...RULES, slotStepMin: 60 },
        }),
      );
      expect(slots.map((s) => s.time)).toEqual(['01:00', '03:00', '04:00']);
    });
  });
});
