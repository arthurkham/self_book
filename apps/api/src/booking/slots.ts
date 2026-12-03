import type { Slot, SlotRules } from '@selfbook/contracts';

import type { LocalInterval } from '../schedule/working-hours';

// Slot engine (spec §5.3): a pure function, so every rule is unit-tested without a database.
// Working hours are local times in the salon timezone; everything else is a UTC instant.
// Temporal (built into Node 26) converts between the two, including DST transitions.

const MINUTE_MS = 60_000;

/** A busy UTC range [start, end) in epoch milliseconds: a time block or a booking with its buffer. */
export interface BusyRange {
  start: number;
  end: number;
}

export interface SlotInput {
  /** Local date `YYYY-MM-DD` in the salon timezone. */
  date: string;
  timeZone: string;
  /** Working intervals of the date (a day off already gives none). */
  intervals: LocalInterval[];
  /** Time blocks and blocking bookings that may overlap the date. */
  busy: BusyRange[];
  durationMin: number;
  bufferAfterMin: number;
  rules: SlotRules;
  /** Current instant, epoch milliseconds. */
  now: number;
}

/** `date` + local `HH:MM` (where `24:00` is the next midnight) → epoch milliseconds. */
export function localToEpoch(date: string, time: string, timeZone: string): number {
  const base = Temporal.PlainDate.from(date);
  const [day, clock] = time === '24:00' ? [base.add({ days: 1 }), '00:00'] : [base, time];
  return Temporal.PlainDateTime.from(`${day.toString()}T${clock}`).toZonedDateTime(timeZone, {
    disambiguation: 'compatible',
  }).epochMilliseconds;
}

/** Epoch milliseconds → local `HH:MM` in the timezone. */
export function epochToLocalTime(epochMs: number, timeZone: string): string {
  return Temporal.Instant.fromEpochMilliseconds(epochMs)
    .toZonedDateTimeISO(timeZone)
    .toPlainTime()
    .toString({ smallestUnit: 'minute' });
}

/** Epoch milliseconds → local date `YYYY-MM-DD` in the timezone. */
export function epochToLocalDate(epochMs: number, timeZone: string): string {
  return Temporal.Instant.fromEpochMilliseconds(epochMs)
    .toZonedDateTimeISO(timeZone)
    .toPlainDate()
    .toString();
}

/** Today (`YYYY-MM-DD`) in the timezone. */
export function localToday(now: number, timeZone: string): string {
  return epochToLocalDate(now, timeZone);
}

/** `date` plus `days` calendar days. */
export function addDays(date: string, days: number): string {
  return Temporal.PlainDate.from(date).add({ days }).toString();
}

/** The last date guests can book: today + the booking horizon. */
export function lastBookableDate(now: number, timeZone: string, horizonDays: number): string {
  return addDays(localToday(now, timeZone), horizonDays);
}

/**
 * Free start times of one date:
 * - a grid of `slotStepMin` from the start of each working interval;
 * - the service must end by the end of the interval; so must its buffer unless
 *   `allowBufferPastClosing`;
 * - the service plus its buffer must not overlap any busy range;
 * - not earlier than `now + minLeadTimeMin`; no dates in the past or beyond the horizon.
 */
export function computeSlots(input: SlotInput): Slot[] {
  const { date, timeZone, rules, now } = input;
  const today = localToday(now, timeZone);
  if (date < today || date > lastBookableDate(now, timeZone, rules.horizonDays)) return [];

  const duration = input.durationMin * MINUTE_MS;
  const blocked = (input.durationMin + input.bufferAfterMin) * MINUTE_MS;
  const step = rules.slotStepMin * MINUTE_MS;
  const earliest = now + rules.minLeadTimeMin * MINUTE_MS;

  const slots: Slot[] = [];
  for (const interval of input.intervals) {
    const open = localToEpoch(date, interval.start, timeZone);
    const close = localToEpoch(date, interval.end, timeZone);
    const mustEndBy = (start: number) =>
      rules.allowBufferPastClosing ? start + duration : start + blocked;

    for (let start = open; mustEndBy(start) <= close; start += step) {
      if (start < earliest) continue;
      const end = start + blocked;
      if (input.busy.some((b) => b.start < end && b.end > start)) continue;
      slots.push({
        startsAt: new Date(start).toISOString(),
        time: epochToLocalTime(start, timeZone),
      });
    }
  }
  return slots;
}
