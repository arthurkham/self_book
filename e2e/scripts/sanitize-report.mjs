// Turns the raw Playwright JSON report into `diagnostics/summary.json`, the only report CI
// publishes for the `setup` and `recovery` projects. Their screens show recovery codes and TOTP
// keys, and a failing `expect` stores an ARIA snapshot of the page in the raw results, so those
// results stay in `test-results-private/` and never leave the runner.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { safeMessage } from './safe-message.mjs';

const RAW_REPORT = 'test-results-private/report.json';
const SUMMARY = 'diagnostics/summary.json';
function* tests(suite) {
  for (const spec of suite.specs ?? []) {
    for (const test of spec.tests ?? []) yield { spec, test };
  }
  for (const child of suite.suites ?? []) yield* tests(child);
}

export function summarize(report) {
  const rows = [];
  for (const root of report.suites ?? []) {
    for (const { spec, test } of tests(root)) {
      const result = test.results?.at(-1);
      rows.push({
        project: test.projectName,
        file: spec.file,
        title: spec.title,
        status: result?.status ?? 'skipped',
        durationMs: result?.duration ?? 0,
        // Only the notes the tests add themselves (navigation path, status, redirect).
        annotations: (test.annotations ?? []).map(({ type, description }) => ({
          type,
          description,
        })),
        errors: (result?.errors ?? []).map((error) => safeMessage(error.message)),
      });
    }
  }
  return { stats: report.stats, tests: rows };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (!existsSync(RAW_REPORT)) {
    console.log(`No report at ${RAW_REPORT}: nothing to publish.`);
    process.exit(0);
  }
  const report = JSON.parse(readFileSync(RAW_REPORT, 'utf8'));
  mkdirSync('diagnostics', { recursive: true });
  writeFileSync(SUMMARY, `${JSON.stringify(summarize(report), null, 2)}\n`);
  console.log(`Wrote ${SUMMARY}.`);
}
