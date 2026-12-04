import { describe, expect, it } from 'vitest';

import { alertRecipients } from './security-alert-notifications.service';

describe('alertRecipients', () => {
  const login = 'owner@example.com';

  it('adds the security contact to a recovery-code login and a new authenticator', () => {
    expect(alertRecipients('RECOVERY_CODE_LOGIN', login, 'dev@example.net')).toEqual([
      { role: 'LOGIN', address: login },
      { role: 'SECURITY_CONTACT', address: 'dev@example.net' },
    ]);
    expect(alertRecipients('AUTHENTICATOR_REPLACED', login, 'dev@example.net')).toHaveLength(2);
  });

  it('sends other alerts to the login email only', () => {
    const only = [{ role: 'LOGIN', address: login }];
    expect(alertRecipients('RECOVERY_CODES_REISSUED', login, 'dev@example.net')).toEqual(only);
    expect(alertRecipients('LOGIN_SESSION_CLOSED', login, 'dev@example.net')).toEqual(only);
    expect(alertRecipients('PASSWORD_CHANGED', login, 'dev@example.net')).toEqual(only);
  });

  it('works without a security contact and does not repeat the login email', () => {
    const only = [{ role: 'LOGIN', address: login }];
    expect(alertRecipients('RECOVERY_CODE_LOGIN', login, undefined)).toEqual(only);
    expect(alertRecipients('RECOVERY_CODE_LOGIN', login, ' Owner@Example.com ')).toEqual(only);
  });
});
