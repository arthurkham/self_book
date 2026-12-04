import { describe, expect, it } from 'vitest';

import { generateTotpSecret, matchTotpStep, totpCode, totpStep, totpUri } from './totp';

// RFC 6238 Appendix B, SHA-1 seed "12345678901234567890" (Base32 below), 8 digits there;
// the last 6 digits are the 6-digit code of the same counter.
const RFC_SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

describe('TOTP (RFC 6238, ticket 17)', () => {
  it('matches the RFC 6238 test vectors (6 digits)', () => {
    expect(totpCode(RFC_SECRET, 59_000)).toBe('287082');
    expect(totpCode(RFC_SECRET, 1_111_111_109_000)).toBe('081804');
    expect(totpCode(RFC_SECRET, 2_000_000_000_000)).toBe('279037');
  });

  it('generates 160-bit Base32 secrets without padding', () => {
    const a = generateTotpSecret();
    expect(a).toMatch(/^[A-Z2-7]{32}$/);
    expect(generateTotpSecret()).not.toBe(a);
  });

  it('accepts the previous, current and next step and returns the matched step', () => {
    const now = 1_800_000_000_000;
    const step = totpStep(now);
    expect(matchTotpStep(RFC_SECRET, totpCode(RFC_SECRET, now), now)).toBe(step);
    expect(matchTotpStep(RFC_SECRET, totpCode(RFC_SECRET, now - 30_000), now)).toBe(step - 1);
    expect(matchTotpStep(RFC_SECRET, totpCode(RFC_SECRET, now + 30_000), now)).toBe(step + 1);
    expect(matchTotpStep(RFC_SECRET, totpCode(RFC_SECRET, now + 60_000), now)).toBeNull();
  });

  it('rejects malformed codes', () => {
    expect(matchTotpStep(RFC_SECRET, '12345', 0)).toBeNull();
    expect(matchTotpStep(RFC_SECRET, '12345a', 0)).toBeNull();
  });

  it('builds a Google Authenticator URI with the issuer in the label and as a parameter', () => {
    const raw = totpUri(RFC_SECRET, 'Studio Anna', 'owner@example.com');
    expect(raw.startsWith('otpauth://totp/Studio%20Anna:owner%40example.com?')).toBe(true);
    const uri = new URL(raw);
    expect(uri.searchParams.get('issuer')).toBe('Studio Anna');
    expect(uri.searchParams.get('secret')).toBe(RFC_SECRET);
    expect(uri.searchParams.get('digits')).toBe('6');
    expect(uri.searchParams.get('period')).toBe('30');
  });
});
