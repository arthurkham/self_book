import {
  TimeBlockInputSchema,
  TimeBlockRangeSchema,
  TimeOfDaySchema,
  WorkingHoursSchema,
} from '@selfbook/contracts';
import { describe, expect, it } from 'vitest';

const week = (overrides: Record<number, object> = {}) => ({
  days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
    weekday,
    isWorking: weekday <= 5,
    start: '09:00',
    end: '18:00',
    ...overrides[weekday],
  })),
});

describe('TimeOfDaySchema', () => {
  it.each(['00:00', '09:05', '23:55', '24:00'])('accepts %s', (v) => {
    expect(TimeOfDaySchema.safeParse(v).success).toBe(true);
  });

  it.each(['9:00', '09:07', '24:05', '25:00', '09:60', ''])('rejects %s', (v) => {
    expect(TimeOfDaySchema.safeParse(v).success).toBe(false);
  });
});

describe('WorkingHoursSchema', () => {
  it('accepts a normal week', () => {
    expect(WorkingHoursSchema.safeParse(week()).success).toBe(true);
  });

  it('rejects end before or equal to start on a working day', () => {
    const res = WorkingHoursSchema.safeParse(week({ 1: { start: '18:00', end: '09:00' } }));
    expect(res.success).toBe(false);
    expect(res.error?.issues[0]?.path).toEqual(['days', 0, 'end']);
    expect(WorkingHoursSchema.safeParse(week({ 2: { end: '09:00' } })).success).toBe(false);
  });

  it('ignores the hours of a day off', () => {
    expect(
      WorkingHoursSchema.safeParse(week({ 7: { isWorking: false, start: '18:00', end: '09:00' } }))
        .success,
    ).toBe(true);
  });

  it('requires all seven days, Monday first', () => {
    const six = { days: week().days.slice(0, 6) };
    expect(WorkingHoursSchema.safeParse(six).success).toBe(false);
    const shuffled = { days: [...week().days].reverse() };
    expect(WorkingHoursSchema.safeParse(shuffled).success).toBe(false);
  });
});

describe('TimeBlockInputSchema', () => {
  it('requires end after start', () => {
    const res = TimeBlockInputSchema.safeParse({
      startsAt: '2026-12-01T10:00:00Z',
      endsAt: '2026-12-01T10:00:00Z',
    });
    expect(res.success).toBe(false);
    expect(res.error?.issues[0]?.path).toEqual(['endsAt']);
  });

  it('limits a block to 31 days', () => {
    const ok = { startsAt: '2026-12-01T00:00:00Z', endsAt: '2027-01-01T00:00:00Z' };
    const tooLong = { startsAt: '2026-12-01T00:00:00Z', endsAt: '2027-01-01T00:00:01Z' };
    expect(TimeBlockInputSchema.safeParse(ok).success).toBe(true);
    expect(TimeBlockInputSchema.safeParse(tooLong).success).toBe(false);
  });

  it('defaults the comment to an empty string', () => {
    const res = TimeBlockInputSchema.parse({
      startsAt: '2026-12-01T10:00:00+01:00',
      endsAt: '2026-12-01T11:00:00+01:00',
    });
    expect(res.comment).toBe('');
  });
});

describe('TimeBlockRangeSchema', () => {
  it('limits listing to 62 days', () => {
    expect(
      TimeBlockRangeSchema.safeParse({ from: '2026-12-01T00:00:00Z', to: '2027-02-01T00:00:00Z' })
        .success,
    ).toBe(true);
    expect(
      TimeBlockRangeSchema.safeParse({ from: '2026-12-01T00:00:00Z', to: '2027-02-02T00:00:00Z' })
        .success,
    ).toBe(false);
  });
});
