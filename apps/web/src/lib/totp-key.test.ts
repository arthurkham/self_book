import { describe, expect, it } from 'vitest';

import { manualKey } from './totp-key';

describe('manualKey', () => {
  it('takes the secret of the URI and groups it', () => {
    const uri = 'otpauth://totp/Salon:a%40b.pl?issuer=Salon&secret=JBSWY3DPEHPK3PXP&digits=6';
    expect(manualKey(uri)).toBe('JBSW Y3DP EHPK 3PXP');
  });

  it('refuses a URI without a secret', () => {
    expect(() => manualKey('otpauth://totp/Salon')).toThrow();
  });
});
