import { SalonSettingsSchema } from '@selfbook/contracts';
import { describe, expect, it } from 'vitest';

import { securityAlertEmail } from './security-alert-email';

const event = { kind: 'LOGIN_SESSION_CLOSED' as const, occurredAt: '2026-12-04T14:05:00.000Z' };
const salon = (adminLanguage: 'pl' | 'en') =>
  SalonSettingsSchema.parse({ name: 'Studio Anna', adminLanguage });

describe('securityAlertEmail', () => {
  it('tells when it happened, in the salon time zone, and links the security settings', () => {
    const email = securityAlertEmail(event, salon('en'), 'https://studio.example');
    expect(email.subject).toBe('A login to the admin panel was stopped — Studio Anna');
    expect(email.text).toContain('15:05 (Europe/Warsaw)');
    expect(email.text).toContain('https://studio.example/admin/settings/security');
  });

  it('is written in the admin language', () => {
    const email = securityAlertEmail(event, salon('pl'), 'https://studio.example');
    expect(email.subject).toBe('Przerwano próbę logowania do panelu — Studio Anna');
    expect(email.text).toContain('Czas: ');
  });
});
