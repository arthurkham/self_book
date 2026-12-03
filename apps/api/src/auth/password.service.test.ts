import { describe, expect, it } from 'vitest';

import { PasswordService } from './password.service';

describe('PasswordService', () => {
  const passwords = new PasswordService();

  it('hashes with Argon2id and OWASP parameters', async () => {
    const hash = await passwords.hash('s3cret-password');
    expect(hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
  });

  it('verifies the right password only', async () => {
    const hash = await passwords.hash('s3cret-password');
    expect(await passwords.verify(hash, 's3cret-password')).toBe(true);
    expect(await passwords.verify(hash, 'wrong')).toBe(false);
  });

  it('never accepts a malformed stored hash', async () => {
    expect(await passwords.verify('not-a-hash', 'anything')).toBe(false);
  });

  it('dummy verification always fails', async () => {
    expect(await passwords.verifyAgainstDummy('anything')).toBe(false);
  });
});
