import type { AdminBookingWarning } from '@selfbook/contracts';

import type { LocalInterval } from '../schedule/working-hours';
import { type BusyRange, localToEpoch } from './slots';

// Soft checks for bookings the admin makes or moves (spec §5.3, tickets 14 and 15). A pure
// function, so every rule is unit-tested without a database. The admin may confirm any of
// them; only the DB constraint against overlapping bookings is never bypassed.

export interface AdminCheckInput {
  /** Local date `YYYY-MM-DD` of the start, in the salon timezone. */
  date: string;
  timeZone: string;
  /** Working intervals of that weekday (ignoring days off). */
  weekdayIntervals: LocalInterval[];
  /** The date is in the list of days off. */
  isDayOff: boolean;
  /** Time blocks that may overlap the booking. */
  blocks: BusyRange[];
  /** Epoch ms: start, end of the service, end of the buffer. */
  startsAt: number;
  endsAt: number;
  blockedUntil: number;
  now: number;
}

/** Warnings in a stable order: DAY_OFF / OUTSIDE_HOURS, TIME_BLOCK, IN_PAST. */
export function adminBookingWarnings(input: AdminCheckInput): AdminBookingWarning[] {
  const warnings: AdminBookingWarning[] = [];
  if (input.isDayOff || input.weekdayIntervals.length === 0) {
    warnings.push('DAY_OFF');
  } else {
    // The service itself must fit one working interval; its buffer is the master's own time.
    const fits = input.weekdayIntervals.some(
      (i) =>
        localToEpoch(input.date, i.start, input.timeZone) <= input.startsAt &&
        input.endsAt <= localToEpoch(input.date, i.end, input.timeZone),
    );
    if (!fits) warnings.push('OUTSIDE_HOURS');
  }
  if (input.blocks.some((b) => b.start < input.blockedUntil && b.end > input.startsAt)) {
    warnings.push('TIME_BLOCK');
  }
  if (input.startsAt < input.now) warnings.push('IN_PAST');
  return warnings;
}
