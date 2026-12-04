/**
 * The time source of TOTP checks. Tests replace it to produce codes of distinct time steps
 * without waiting 30 seconds (replay protection refuses a step twice).
 */
export const CLOCK = Symbol('CLOCK');

export interface Clock {
  now(): number;
}

export const systemClock: Clock = { now: () => Date.now() };
