import { HttpException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

import { TOTP_USER_FAILURE_LIMIT, TotpLimits } from './totp-limits';

describe('TotpLimits', () => {
  const now = 1_000_000;
  /** A new IP per attempt: only the user limit is under test. */
  const take = (limits: TotpLimits, i: number, at = now) => limits.attempt(`ip-${i}`, 'user', at);

  it('counts attempts in flight against the user', () => {
    const limits = new TotpLimits();
    for (let i = 0; i < TOTP_USER_FAILURE_LIMIT; i++) take(limits, i);
    expect(() => take(limits, 99)).toThrow(HttpException);
  });

  it('gives back an attempt whose code was not wrong', () => {
    const limits = new TotpLimits();
    for (let i = 0; i < 100; i++) take(limits, i)();
    for (let i = 100; i < 100 + TOTP_USER_FAILURE_LIMIT; i++) take(limits, i);
    expect(() => take(limits, 999)).toThrow(HttpException);
  });

  it('forgets wrong codes after 15 minutes', () => {
    const limits = new TotpLimits();
    for (let i = 0; i < TOTP_USER_FAILURE_LIMIT; i++) take(limits, i);
    expect(() => take(limits, 99, now + 15 * 60_000)).not.toThrow();
  });
});
