import { BookingPublicIdSchema } from '@selfbook/contracts';
import { describe, expect, it } from 'vitest';

import { newPublicId, pgErrorCode } from './booking.service';

describe('pgErrorCode', () => {
  it('reads the SQLSTATE of a pg error or of a wrapped one', () => {
    expect(pgErrorCode({ code: '23P01' })).toBe('23P01');
    expect(pgErrorCode(new Error('wrapped', { cause: { code: '23P01' } }))).toBe('23P01');
  });

  it('ignores non-SQLSTATE codes and non-errors', () => {
    expect(pgErrorCode({ code: 'ECONNREFUSED' })).toBeUndefined();
    expect(pgErrorCode(null)).toBeUndefined();
    expect(pgErrorCode('23P01')).toBeUndefined();
  });
});

describe('newPublicId', () => {
  it('is 128 random bits in base64url (22 characters)', () => {
    const ids = new Set(Array.from({ length: 100 }, newPublicId));
    expect(ids.size).toBe(100);
    for (const id of ids) expect(BookingPublicIdSchema.safeParse(id).success).toBe(true);
  });
});
