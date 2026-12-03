import {
  PublicSalonSchema,
  SalonSettingsSchema,
  SalonSettingsUpdateSchema,
} from '@selfbook/contracts';
import { describe, expect, it } from 'vitest';

describe('SalonSettingsSchema', () => {
  it('fills every field with defaults (spec §5.3, §8, §9.3)', () => {
    const s = SalonSettingsSchema.parse({});
    expect(s).toMatchObject({
      timezone: 'Europe/Warsaw',
      currency: 'PLN',
      landingLanguage: 'pl',
      adminLanguage: 'pl',
      address: { country: 'PL' },
      slotRules: {
        slotStepMin: 15,
        minLeadTimeMin: 120,
        horizonDays: 60,
        allowBufferPastClosing: false,
      },
      antiSpam: { maxActiveFutureBookingsPerPhone: 2 },
    });
  });

  it('keeps stored values and defaults only the missing ones', () => {
    const s = SalonSettingsSchema.parse({ name: 'Studio', slotRules: { horizonDays: 30 } });
    expect(s.name).toBe('Studio');
    expect(s.slotRules).toMatchObject({ horizonDays: 30, slotStepMin: 15 });
  });

  it('normalizes the phone to E.164 with PL as default region', () => {
    expect(SalonSettingsSchema.parse({ phone: ' 500 600 700 ' }).phone).toBe('+48500600700');
    expect(SalonSettingsSchema.parse({ phone: '' }).phone).toBe('');
    expect(SalonSettingsSchema.safeParse({ phone: '12' }).success).toBe(false);
  });

  it('accepts only http(s) links', () => {
    expect(SalonSettingsSchema.safeParse({ links: { website: 'https://salon.pl' } }).success).toBe(
      true,
    );
    expect(
      SalonSettingsSchema.safeParse({ links: { website: 'javascript:alert(1)' } }).success,
    ).toBe(false);
  });

  it('rejects slot steps outside the allowed set', () => {
    expect(SalonSettingsSchema.safeParse({ slotRules: { slotStepMin: 7 } }).success).toBe(false);
  });
});

describe('SalonSettingsUpdateSchema', () => {
  it('requires a name and drops the fixed fields', () => {
    expect(SalonSettingsUpdateSchema.safeParse({}).success).toBe(false);
    const parsed = SalonSettingsUpdateSchema.parse({
      name: 'Studio',
      timezone: 'Europe/London',
      currency: 'EUR',
    });
    expect(parsed).not.toHaveProperty('timezone');
    expect(parsed).not.toHaveProperty('currency');
  });
});

describe('PublicSalonSchema', () => {
  it('exposes no internal rules or limits', () => {
    const pub = PublicSalonSchema.parse(SalonSettingsSchema.parse({}));
    expect(pub).not.toHaveProperty('slotRules');
    expect(pub).not.toHaveProperty('antiSpam');
  });
});
