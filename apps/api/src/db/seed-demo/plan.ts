import type { BookingStatus } from '@selfbook/contracts';

import { addDays, localToEpoch } from '../../booking/slots';
import { weekdayOf } from '../../schedule/working-hours';

// Pure planning of the demo calendar: which bookings exist, when and in which state.
// Deterministic for a given "today", so every demo starts from the same picture.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Small seeded PRNG (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface PlanInput {
  /** Monday of the current week, local date. */
  weekStart: string;
  now: number;
  timeZone: string;
  hours: Record<number, { start: string; end: string }>;
  services: { durationMin: number; bufferAfterMin: number }[];
  clientCount: number;
  /** Gets only two past no-shows instead of random bookings (the blocked client). */
  noShowClient: number;
  daysOff: string[];
  /** Busy UTC ranges (time blocks) to plan around. */
  blocks: { start: number; end: number }[];
}

export interface PlannedBooking {
  client: number;
  service: number;
  startsAt: number;
  endsAt: number;
  blockedUntil: number;
  status: BookingStatus;
  online: boolean;
  createdAt: number;
  acknowledged: boolean;
  cancelledAt: number | null;
  cancelReasonIndex: number | null;
  commentIndex: number | null;
}

/** Past: every status shows up (spec §5.2), most visits completed. */
const PAST_STATUSES: [BookingStatus, number][] = [
  ['COMPLETED', 0.62],
  ['NO_SHOW', 0.1],
  ['CANCELLED', 0.12],
  ['CONFIRMED', 0.1], // the master has not marked the visit yet
  ['PENDING', 0.06],
];
const FUTURE_STATUSES: [BookingStatus, number][] = [
  ['CONFIRMED', 0.84],
  ['CANCELLED', 0.1],
  ['PENDING', 0.06],
];

function weighted<T>(random: () => number, options: [T, number][]): T {
  let r = random() * options.reduce((s, [, w]) => s + w, 0);
  for (const [value, w] of options) {
    if ((r -= w) <= 0) return value;
  }
  return options.at(-1)![0];
}

/**
 * Two past weeks, the current week and two next weeks. Bookings are packed into the working
 * hours with random gaps, never overlapping each other (including buffers) or the time blocks.
 */
export function planBookings(input: PlanInput, random = rng(20261127)): PlannedBooking[] {
  const first = addDays(input.weekStart, -14);
  const days = Array.from({ length: 35 }, (_, i) => addDays(first, i));
  const pickable = Array.from({ length: input.clientCount }, (_, i) => i).filter(
    (i) => i !== input.noShowClient,
  );
  const planned: PlannedBooking[] = [];

  for (const date of days) {
    const hours = input.hours[weekdayOf(date)];
    if (!hours || input.daysOff.includes(date)) continue;
    const open = localToEpoch(date, hours.start, input.timeZone);
    const close = localToEpoch(date, hours.end, input.timeZone);
    const target = Math.round((close - open) / HOUR / 2.2 - random() * 1.5);
    let cursor = open;

    for (let n = 0; n < target; n++) {
      cursor += Math.floor(random() * 4) * 15 * MINUTE; // a 0–45 min gap
      const service = Math.floor(random() * input.services.length);
      const { durationMin, bufferAfterMin } = input.services[service]!;
      let start = cursor;
      // Jump over a time block that would overlap.
      for (const b of input.blocks) {
        const until = start + (durationMin + bufferAfterMin) * MINUTE;
        if (b.start < until && b.end > start) start = b.end;
      }
      const endsAt = start + durationMin * MINUTE;
      const blockedUntil = endsAt + bufferAfterMin * MINUTE;
      if (blockedUntil > close) break;
      cursor = blockedUntil;

      const past = endsAt <= input.now;
      const status = weighted(random, past ? PAST_STATUSES : FUTURE_STATUSES);
      const online = random() < 0.7;
      const createdAt = Math.min(input.now - HOUR, start - (1 + Math.floor(random() * 10)) * DAY);
      const cancelledAt =
        status === 'CANCELLED'
          ? Math.min(input.now - HOUR, start - Math.floor(random() * 2 + 1) * DAY)
          : null;
      planned.push({
        client: pickable[Math.floor(random() * pickable.length)]!,
        service,
        startsAt: start,
        endsAt,
        blockedUntil,
        status,
        online,
        createdAt: Math.min(createdAt, cancelledAt ?? createdAt),
        acknowledged: true,
        cancelledAt,
        cancelReasonIndex: status === 'CANCELLED' ? Math.floor(random() * 4) : null,
        commentIndex: random() < 0.25 ? Math.floor(random() * 5) : null,
      });
    }
  }

  // The blocked client's history: two no-shows (picked before the status top-up).
  planned
    .filter((b) => b.endsAt <= input.now && b.status === 'COMPLETED')
    .slice(0, 2)
    .forEach((b) => {
      b.client = input.noShowClient;
      b.status = 'NO_SHOW';
    });
  ensureEveryPastStatus(planned, input.now);
  markNewest(planned, input.now);
  return planned;
}

/** Guarantees at least two past bookings in every status (the demo shows all of them). */
function ensureEveryPastStatus(planned: PlannedBooking[], now: number): void {
  const past = planned.filter((b) => b.endsAt <= now);
  for (const [status] of PAST_STATUSES) {
    let missing = 2 - past.filter((b) => b.status === status).length;
    for (const b of past) {
      if (missing <= 0) break;
      if (b.status !== 'COMPLETED' || past.filter((p) => p.status === 'COMPLETED').length <= 4)
        continue;
      b.status = status;
      b.cancelledAt = status === 'CANCELLED' ? Math.min(now - HOUR, b.startsAt - DAY) : null;
      b.cancelReasonIndex = status === 'CANCELLED' ? 0 : null;
      missing--;
    }
  }
}

/** The three most recent online bookings of upcoming visits are still unseen (badge). */
function markNewest(planned: PlannedBooking[], now: number): void {
  const upcoming = planned.filter((b) => b.startsAt > now && b.online && b.status !== 'CANCELLED');
  upcoming.slice(0, 3).forEach((b, i) => {
    b.acknowledged = false;
    b.createdAt = now - (i + 1) * 2 * HOUR;
  });
}
