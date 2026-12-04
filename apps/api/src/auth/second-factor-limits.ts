import { HttpException, HttpStatus, Injectable } from '@nestjs/common';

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
/** Attempts per client IP over the TOTP endpoints and TOTP re-checks (spec §2.3). */
export const TOTP_IP_LIMIT = 10;
/** Attempts per client IP at the recovery-code login (spec §2.4). */
export const RECOVERY_IP_LIMIT = 5;
/**
 * Wrong codes per account over all sessions and IPs, TOTP and recovery codes together
 * (spec §2.3–2.4). Checks still in flight hold a place.
 */
export const CODE_USER_FAILURE_LIMIT = 20;
/** Wrong codes in one unfinished session, TOTP and recovery codes together; the last deletes it. */
export const CODE_SESSION_FAILURE_LIMIT = 5;
/** Wrong current-password checks per account over all forms and sessions (spec §2.3). */
export const PASSWORD_RECHECK_USER_LIMIT = 10;
/** Wrong re-checks in a row in an open session; the last one deletes it (spec §2.3). */
export const RECHECK_SESSION_FAILURE_LIMIT = 5;

const tooMany = () =>
  new HttpException(
    { code: 'TOO_MANY_REQUESTS', message: 'Too many attempts, try again later' },
    HttpStatus.TOO_MANY_REQUESTS,
  );

/** A counted attempt: call `right` when its factor turned out right, to take the count back. */
export interface Attempt {
  right(): void;
}

/** A recovery-code check: `right` as above, `finish` always (frees the one-check-per-account slot). */
export interface RecoveryAttempt extends Attempt {
  finish(): void;
}

/**
 * The in-memory limits on second factors and password re-checks (ADR-0005). The per-session
 * counters live in the database. Every method checks all its limits first and only then counts,
 * in one synchronous step, so a refused (`429`) request counts nowhere and parallel requests
 * cannot all pass on the same count. An attempt counts against the account as a failure from
 * the start; `right()` takes it back.
 */
@Injectable()
export class SecondFactorLimits {
  private readonly totpIp = new WindowCounter(TOTP_IP_LIMIT, WINDOW_MS);
  private readonly recoveryIp = new WindowCounter(RECOVERY_IP_LIMIT, WINDOW_MS);
  private readonly codeFailures = new WindowCounter(CODE_USER_FAILURE_LIMIT, WINDOW_MS);
  private readonly passwordFailures = new WindowCounter(PASSWORD_RECHECK_USER_LIMIT, WINDOW_MS);
  private readonly recoveryChecks = new Set<string>();

  /** A TOTP code: at login, as a re-check, or the first code of a new authenticator. */
  totp(ip: string, userId: string, now: number): Attempt {
    if (this.totpIp.isFull(ip, now) || this.codeFailures.isFull(userId, now)) throw tooMany();
    this.totpIp.add(ip, now);
    return this.codeFailure(userId, now);
  }

  /**
   * A recovery code at login. A malformed one (`wellFormed` false) counts against the IP only
   * and returns null; a well-formed one also holds the account's only recovery-check slot.
   */
  recovery(ip: string, userId: string, now: number, wellFormed: boolean): RecoveryAttempt | null {
    if (
      this.recoveryIp.isFull(ip, now) ||
      this.codeFailures.isFull(userId, now) ||
      this.recoveryChecks.has(userId)
    ) {
      throw tooMany();
    }
    this.recoveryIp.add(ip, now);
    if (!wellFormed) return null;
    this.recoveryChecks.add(userId);
    const attempt = this.codeFailure(userId, now);
    return { right: attempt.right, finish: () => this.recoveryChecks.delete(userId) };
  }

  /**
   * The factors of an action in an open session: the current password and/or a TOTP code.
   * Returns one attempt per factor asked for.
   */
  recheck(
    ip: string,
    userId: string,
    now: number,
    factors: { password: boolean; code: boolean },
  ): { password: Attempt | null; code: Attempt | null } {
    if (
      (factors.password && this.passwordFailures.isFull(userId, now)) ||
      (factors.code && (this.totpIp.isFull(ip, now) || this.codeFailures.isFull(userId, now)))
    ) {
      throw tooMany();
    }
    let password: Attempt | null = null;
    if (factors.password) {
      this.passwordFailures.add(userId, now);
      password = { right: once(() => this.passwordFailures.remove(userId, now)) };
    }
    return { password, code: factors.code ? this.totp(ip, userId, now) : null };
  }

  private codeFailure(userId: string, now: number): Attempt {
    this.codeFailures.add(userId, now);
    return { right: once(() => this.codeFailures.remove(userId, now)) };
  }
}

function once(fn: () => void): () => void {
  let done = false;
  return () => {
    if (done) return;
    done = true;
    fn();
  };
}
