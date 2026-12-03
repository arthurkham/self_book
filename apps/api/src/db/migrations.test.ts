import { describe, expect, it } from 'vitest';

import { isMigrationStateCurrent, latestJournalTimestamp } from './migrations';

describe('isMigrationStateCurrent', () => {
  it('is current when the newest applied migration matches the journal', () => {
    expect(isMigrationStateCurrent(1000, 1000)).toBe(true);
  });

  it('is not current when migrations are pending', () => {
    expect(isMigrationStateCurrent(2000, 1000)).toBe(false);
  });

  it('is not current when nothing has been applied yet', () => {
    expect(isMigrationStateCurrent(1000, null)).toBe(false);
  });

  it('is current when the journal is empty', () => {
    expect(isMigrationStateCurrent(null, null)).toBe(true);
  });
});

describe('latestJournalTimestamp', () => {
  it('reads the newest entry from the shipped journal', () => {
    expect(latestJournalTimestamp()).toEqual(expect.any(Number));
  });
});
