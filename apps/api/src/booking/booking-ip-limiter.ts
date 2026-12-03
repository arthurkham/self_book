/**
 * At most `limit` successful bookings per client IP within a sliding window (spec §8).
 * In memory, like the throttler: one API instance, counters reset on restart. IPs never reach
 * the database.
 *
 * A booking reserves a place before it starts and gives it back if it fails, so failed attempts
 * (slot taken, form errors) never use up the allowance and parallel requests cannot exceed it.
 */
export class BookingIpLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(
    readonly limit = 5,
    readonly windowMs = 60 * 60_000,
    private readonly clock: () => number = Date.now,
  ) {}

  /** Reserves a place for `ip`; returns a function that gives it back, or null when full. */
  reserve(ip: string): (() => void) | null {
    const now = this.clock();
    if (this.hits.size > 10_000) this.sweep(now);
    const recent = (this.hits.get(ip) ?? []).filter((t) => t > now - this.windowMs);
    if (recent.length >= this.limit) {
      this.hits.set(ip, recent);
      return null;
    }
    recent.push(now);
    this.hits.set(ip, recent);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const list = this.hits.get(ip);
      const i = list?.indexOf(now) ?? -1;
      if (list && i >= 0) list.splice(i, 1);
      if (list?.length === 0) this.hits.delete(ip);
    };
  }

  /** Drops IPs without hits in the window, so the map cannot grow without bound. */
  private sweep(now: number): void {
    for (const [ip, list] of this.hits) {
      if (!list.some((t) => t > now - this.windowMs)) this.hits.delete(ip);
    }
  }
}
