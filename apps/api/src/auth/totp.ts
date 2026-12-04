import { randomBytes } from 'node:crypto';

import { Secret, TOTP } from 'otpauth';

/** RFC 6238 parameters every authenticator app supports (spec §2.2, ADR-0004). */
export const TOTP_PERIOD_SECONDS = 30;
const DIGITS = 6;
/** Accepted steps around the current one: previous, current and next. */
const WINDOW = 1;

/** A new 160-bit secret in RFC 4648 Base32 without padding (32 characters). */
export function generateTotpSecret(): string {
  return new Secret({ buffer: new Uint8Array(randomBytes(20)).buffer }).base32;
}

function totp(secretBase32: string, issuer = 'selfbook', account = 'admin'): TOTP {
  return new TOTP({
    issuer,
    label: account,
    issuerInLabel: true,
    algorithm: 'SHA1',
    digits: DIGITS,
    period: TOTP_PERIOD_SECONDS,
    secret: Secret.fromBase32(secretBase32),
  });
}

/** `otpauth://totp/<issuer>:<account>?issuer=<issuer>&secret=…` (Google Authenticator format). */
export function totpUri(secretBase32: string, issuer: string, account: string): string {
  return totp(secretBase32, issuer, account).toString();
}

/** The 30-second time step of an instant. */
export function totpStep(nowMs: number): number {
  return Math.floor(nowMs / 1000 / TOTP_PERIOD_SECONDS);
}

/**
 * The time step at which `code` matches (previous, current or next step), or null. The caller
 * stores the step and refuses any code at or before it (replay protection).
 */
export function matchTotpStep(secretBase32: string, code: string, nowMs: number): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const delta = totp(secretBase32).validate({ token: code, timestamp: nowMs, window: WINDOW });
  return delta === null ? null : totpStep(nowMs) + delta;
}

/** The code of an instant: dev / demo `pnpm totp` and tests. */
export function totpCode(secretBase32: string, nowMs: number): string {
  return totp(secretBase32).generate({ timestamp: nowMs });
}
