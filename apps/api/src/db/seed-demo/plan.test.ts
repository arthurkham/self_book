import { describe, expect, it } from 'vitest';

import { DEMO_CLIENTS, DEMO_HOURS, DEMO_SERVICES } from './data';
import { planBookings } from './plan';

const NOW = Date.parse('2026-11-27T14:00:00Z'); // Friday afternoon in Warsaw
const input = {
  weekStart: '2026-11-23',
  now: NOW,
  timeZone: 'Europe/Warsaw',
  hours: DEMO_HOURS,
  services: DEMO_SERVICES,
  clientCount: DEMO_CLIENTS.length,
  noShowClient: 15,
  daysOff: ['2026-12-16'],
  blocks: [{ start: Date.parse('2026-12-02T12:00:00Z'), end: Date.parse('2026-12-02T14:00:00Z') }],
};

describe('demo booking plan', () => {
  const plan = planBookings(input);

  it('is deterministic', () => {
    expect(planBookings(input)).toEqual(plan);
  });

  it('spans two past weeks to two next weeks with a realistic load', () => {
    const first = Math.min(...plan.map((b) => b.startsAt));
    const last = Math.max(...plan.map((b) => b.startsAt));
    expect(first).toBeGreaterThanOrEqual(Date.parse('2026-11-09T00:00:00Z'));
    expect(last).toBeLessThan(Date.parse('2026-12-14T00:00:00Z'));
    expect(plan.length).toBeGreaterThan(60);
  });

  it('never overlaps (with buffers), time blocks or closed days', () => {
    const blocking = [...plan].sort((a, b) => a.startsAt - b.startsAt);
    for (let i = 1; i < blocking.length; i++) {
      expect(blocking[i]!.startsAt).toBeGreaterThanOrEqual(blocking[i - 1]!.blockedUntil);
    }
    for (const b of plan) {
      expect(b.startsAt >= input.blocks[0]!.end || b.blockedUntil <= input.blocks[0]!.start).toBe(
        true,
      );
      const local = new Date(b.startsAt).toLocaleDateString('en-CA', { timeZone: 'Europe/Warsaw' });
      expect(local).not.toBe('2026-12-16');
      expect(new Date(local).getUTCDay()).not.toBe(0); // no Sundays
    }
  });

  it('has every status in the past, at least twice', () => {
    const past = plan.filter((b) => b.endsAt <= NOW);
    for (const status of ['PENDING', 'CONFIRMED', 'COMPLETED', 'NO_SHOW', 'CANCELLED']) {
      expect(past.filter((b) => b.status === status).length, status).toBeGreaterThanOrEqual(2);
    }
  });

  it('keeps upcoming visits open: confirmed, pending or cancelled only', () => {
    for (const b of plan.filter((p) => p.startsAt > NOW)) {
      expect(['CONFIRMED', 'PENDING', 'CANCELLED']).toContain(b.status);
    }
  });

  it('gives the blocked client exactly two past no-shows', () => {
    const own = plan.filter((b) => b.client === 15);
    expect(own).toHaveLength(2);
    expect(own.every((b) => b.status === 'NO_SHOW' && b.endsAt <= NOW)).toBe(true);
  });

  it('leaves three upcoming online bookings unseen and dates cancellations', () => {
    const unseen = plan.filter((b) => !b.acknowledged);
    expect(unseen).toHaveLength(3);
    expect(unseen.every((b) => b.online && b.startsAt > NOW && b.createdAt < NOW)).toBe(true);
    for (const b of plan.filter((p) => p.status === 'CANCELLED')) {
      expect(b.cancelledAt).not.toBeNull();
      expect(b.cancelledAt!).toBeLessThan(NOW);
    }
    expect(plan.every((b) => b.createdAt < NOW)).toBe(true);
  });
});
