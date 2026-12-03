import { describe, expect, it } from 'vitest';

import { BookingIpLimiter } from './booking-ip-limiter';

const HOUR = 60 * 60_000;

function limiter(limit = 2) {
  let now = 1_000_000;
  const l = new BookingIpLimiter(limit, HOUR, () => now);
  return { l, tick: (ms: number) => (now += ms) };
}

describe('BookingIpLimiter', () => {
  it('allows up to the limit per IP, then refuses', () => {
    const { l } = limiter();
    expect(l.reserve('1.1.1.1')).not.toBeNull();
    expect(l.reserve('1.1.1.1')).not.toBeNull();
    expect(l.reserve('1.1.1.1')).toBeNull();
    expect(l.reserve('2.2.2.2')).not.toBeNull();
  });

  it('gives a place back when the booking fails', () => {
    const { l } = limiter();
    l.reserve('1.1.1.1');
    const release = l.reserve('1.1.1.1')!;
    release();
    release(); // idempotent
    expect(l.reserve('1.1.1.1')).not.toBeNull();
    expect(l.reserve('1.1.1.1')).toBeNull();
  });

  it('forgets bookings older than the window', () => {
    const { l, tick } = limiter();
    l.reserve('1.1.1.1');
    tick(10 * 60_000);
    l.reserve('1.1.1.1');
    tick(HOUR - 10 * 60_000 + 1); // the first booking has left the window
    expect(l.reserve('1.1.1.1')).not.toBeNull();
    expect(l.reserve('1.1.1.1')).toBeNull();
  });
});
