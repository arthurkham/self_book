import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/** Folder with drizzle-kit migrations; shipped next to `dist/` in the API image. */
export const MIGRATIONS_FOLDER = resolve(__dirname, '../../drizzle');

interface Journal {
  entries: { idx: number; when: number; tag: string }[];
}

/** Timestamp (`when`) of the newest migration in the drizzle-kit journal, or null if none. */
export function latestJournalTimestamp(folder: string = MIGRATIONS_FOLDER): number | null {
  const journal = JSON.parse(readFileSync(join(folder, 'meta/_journal.json'), 'utf8')) as Journal;
  const last = journal.entries.at(-1);
  return last ? last.when : null;
}

/**
 * Drizzle's migrator records each applied migration with `created_at` = journal `when`.
 * The database is up to date when its newest record matches the newest journal entry.
 */
export function isMigrationStateCurrent(
  journalLatest: number | null,
  appliedLatest: number | null,
): boolean {
  if (journalLatest === null) return true;
  return appliedLatest !== null && appliedLatest >= journalLatest;
}
