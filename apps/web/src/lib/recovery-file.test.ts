import { describe, expect, it } from 'vitest';

import { isoDate, recoveryCodesFile } from './recovery-file';

describe('recovery codes file', () => {
  it('labels the codes and puts one on each line', () => {
    expect(recoveryCodesFile(['Studio Anna', 'owner@example.com'], ['a1', 'b2'])).toBe(
      'Studio Anna\nowner@example.com\n\na1\nb2\n',
    );
  });

  it('formats the date with leading zeros', () => {
    expect(isoDate(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
  });
});
