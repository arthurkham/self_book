import { HttpException, HttpStatus } from '@nestjs/common';

/** A sliding-window counter in memory (single API instance, spec §6; reset on restart). */
export class WindowCounter {
  private readonly hits = new Map<string, number[]>();

  constructor(
    readonly limit: number,
    readonly windowMs: number,
  ) {}

  /** True when `key` already reached the limit within the window. */
  isFull(key: string, now: number): boolean {
    return this.recent(key, now).length >= this.limit;
  }

  add(key: string, now: number): void {
    if (this.hits.size > 10_000) this.sweep(now);
    const list = this.recent(key, now);
    list.push(now);
    this.hits.set(key, list);
  }

  /** Takes back one hit added at `at`. */
  remove(key: string, at: number): void {
    const list = this.hits.get(key);
    const index = list?.indexOf(at) ?? -1;
    if (index >= 0) list!.splice(index, 1);
  }

  private recent(key: string, now: number): number[] {
    return (this.hits.get(key) ?? []).filter((t) => t > now - this.windowMs);
  }

  private sweep(now: number): void {
    for (const [key, list] of this.hits) {
      if (!list.some((t) => t > now - this.windowMs)) this.hits.delete(key);
    }
  }
}

const WINDOW_MS = 15 * 60_000;
/** Attempts per client IP over both TOTP endpoints (spec §2.3). */
export const TOTP_IP_LIMIT = 10;
/** Wrong codes per user over all sessions and IPs, after a valid password (spec §2.3). */
export const TOTP_USER_FAILURE_LIMIT = 20;
/** Wrong codes in one unfinished session; the last one deletes the session. */
export const TOTP_SESSION_FAILURE_LIMIT = 5;

/** The per-IP and per-user TOTP limits (ADR-0004). The per-session one lives in the database. */
export class TotpLimits {
  private readonly ipAttempts = new WindowCounter(TOTP_IP_LIMIT, WINDOW_MS);
  private readonly userFailures = new WindowCounter(TOTP_USER_FAILURE_LIMIT, WINDOW_MS);

  /**
   * Takes an attempt, or throws `429` when the IP or the user is over its limit. The attempt
   * counts against the user as a wrong code from this moment, so that parallel requests cannot
   * all pass on the same count; call the returned function if the code turns out not to be wrong.
   * Check and count happen in one synchronous step.
   */
  attempt(ip: string, userId: string, now: number): () => void {
    if (this.ipAttempts.isFull(ip, now) || this.userFailures.isFull(userId, now)) {
      throw new HttpException(
        { code: 'TOO_MANY_REQUESTS', message: 'Too many attempts, try again later' },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    this.ipAttempts.add(ip, now);
    this.userFailures.add(userId, now);
    return () => this.userFailures.remove(userId, now);
  }
}
