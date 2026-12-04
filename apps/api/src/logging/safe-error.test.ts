import { describe, expect, it } from 'vitest';

import { describeError, safeErrorFields } from './safe-error';

const PII = ['Anna Nowak', '+48500100200', 'anna@example.com', 'Krótkie paznokcie'];

/** Shaped like drizzle-orm's `DrizzleQueryError` wrapping a pg `DatabaseError`. */
class DrizzleQueryError extends Error {
  constructor(
    query: string,
    params: unknown[],
    override cause: unknown,
  ) {
    super(`Failed query: ${query}\nparams: ${params.join(',')}`);
  }
}
class DatabaseError extends Error {
  code = '23505';
  constraint = 'clients_phone_key';
  detail = 'Key (phone)=(+48500100200) already exists.';
}

function failedInsert(): DrizzleQueryError {
  return new DrizzleQueryError(
    'insert into "clients" ("name", "phone", "email") values ($1, $2, $3)',
    ['Anna Nowak', '+48500100200', 'anna@example.com', 'Krótkie paznokcie'],
    new DatabaseError('duplicate key value violates unique constraint "clients_phone_key"'),
  );
}

describe('safe error logging (ticket 15b)', () => {
  it('keeps the allowlisted fields of a multi-line Drizzle error', () => {
    const fields = safeErrorFields(failedInsert());
    expect(fields).toMatchObject({
      errorClass: 'DrizzleQueryError',
      causeClass: 'DatabaseError',
      sqlState: '23505',
      constraint: 'clients_phone_key',
    });
    expect(fields.frames.length).toBeGreaterThan(0);
    expect(fields.frames.every((f) => f.startsWith('at '))).toBe(true);
  });

  it('never puts the message, the params or the pg detail into the log line', () => {
    const err = failedInsert();
    // The real stack starts with the whole multi-line message, params included.
    expect(err.stack).toContain('+48500100200');
    const line = describeError('Unhandled error', err);
    for (const value of [...PII, 'Failed query', 'params:', 'Key (phone)']) {
      expect(line).not.toContain(value);
    }
    expect(line).toMatch(
      /^Unhandled error: DrizzleQueryError \(cause DatabaseError, SQLSTATE 23505, constraint clients_phone_key\)\n {4}at /,
    );
  });

  it('keeps the codes of an SMTP error and nothing that names the recipient', () => {
    const err = Object.assign(new Error('550 <anna@example.com>: Recipient rejected'), {
      code: 'EAUTH',
      responseCode: 550,
      response: '550 <anna@example.com>: Recipient rejected',
      rejected: ['anna@example.com'],
    });
    const line = describeError('Not sent', err);
    expect(line).toMatch(/^Not sent: Error \(code EAUTH, SMTP 550\)\n/);
    expect(line).not.toContain('anna@example.com');
  });

  it('never takes a line of the message for a stack frame', () => {
    const err = new Error('Rejected\n    at <anna@example.com> mailbox full');
    const line = describeError('Not sent', err);
    expect(line).not.toContain('anna@example.com');
    expect(line.split('\n').length).toBeGreaterThan(1);

    // The message changed after the stack was taken: where it ends is unknown, so no frames.
    err.message = 'changed';
    expect(describeError('Not sent', err)).toBe('Not sent: Error');
  });

  it('leaves the frames out on request', () => {
    const err = Object.assign(new Error('550 rejected'), { code: 'EENVELOPE', responseCode: 550 });
    expect(describeError('Not sent', err, { frames: false })).toBe(
      'Not sent: Error (code EENVELOPE, SMTP 550)',
    );
  });

  it('handles values that are not errors', () => {
    expect(describeError('Unhandled error', 'anna@example.com')).toBe('Unhandled error: string');
    expect(describeError('Unhandled error', null)).toBe('Unhandled error: null');
  });

  it('ignores a constraint value that is not an identifier', () => {
    const err = Object.assign(new Error('x'), { code: '23514', constraint: 'Anna Nowak' });
    const fields = safeErrorFields(err);
    expect(fields.sqlState).toBe('23514');
    expect(fields).not.toHaveProperty('constraint');
  });
});
