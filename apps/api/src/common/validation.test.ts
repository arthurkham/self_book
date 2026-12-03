import { describe, expect, it } from 'vitest';

import { issuePath, validationException } from './validation';

describe('validation errors', () => {
  it('flattens issue paths', () => {
    expect(issuePath({ message: 'x', path: ['items', 0, { key: 'serviceId' }] })).toBe(
      'items.0.serviceId',
    );
    expect(issuePath({ message: 'x' })).toBe('');
  });

  it('maps issues to VALIDATION_ERROR with fields', () => {
    const ex = validationException([{ message: 'Required', path: ['password'] }]);
    expect(ex.getStatus()).toBe(400);
    expect(ex.getResponse()).toEqual({
      code: 'VALIDATION_ERROR',
      message: 'Validation failed',
      fields: [{ path: 'password', message: 'Required' }],
    });
  });
});
