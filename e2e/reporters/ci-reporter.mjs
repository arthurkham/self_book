// The reporter of CI runs: statuses, durations and sanitized failures only. Playwright's own
// reporters print the full error text, and that text can quote page text, field values or a
// downloaded file with recovery codes and TOTP keys; the Actions log is public. The raw results
// stay in `test-results-private/` (the JSON report), never in the log.
import { safeMessage } from '../scripts/safe-message.mjs';

const MARKS = { passed: '✓', failed: '✘', timedOut: '✘', interrupted: '✘', skipped: '-' };

export default class CiReporter {
  #counts = { passed: 0, failed: 0, skipped: 0, flaky: 0 };
  #total = 0;

  printsToStdio() {
    return true;
  }

  onBegin(_config, suite) {
    this.#total = suite.allTests().length;
    console.log(`Running ${this.#total} tests`);
  }

  onTestEnd(test, result) {
    const outcome = test.outcome();
    if (outcome === 'skipped') this.#counts.skipped++;
    else if (outcome === 'flaky') this.#counts.flaky++;
    else if (outcome === 'expected') this.#counts.passed++;
    else this.#counts.failed++;

    const project = test.parent.project()?.name ?? '';
    const file = test.location.file.split('/').pop();
    const seconds = (result.duration / 1000).toFixed(1);
    console.log(
      `  ${MARKS[result.status] ?? '?'} [${project}] ${file}:${test.location.line} › ${test.title} (${seconds}s)`,
    );
    if (result.status === 'passed' || result.status === 'skipped') return;
    for (const error of result.errors) {
      for (const line of safeMessage(error.message).split('\n')) console.log(`      ${line}`);
    }
    for (const { type, description } of test.annotations) {
      if (type === 'navigation') console.log(`      ${type}: ${description}`);
    }
  }

  onError(error) {
    // Errors outside a test (config, worker crash): the first line only.
    console.log(`Error: ${safeMessage(error.message).split('\n')[0]}`);
  }

  onEnd(result) {
    const { passed, failed, skipped, flaky } = this.#counts;
    const parts = [`${passed} passed`, `${failed} failed`];
    if (flaky) parts.push(`${flaky} flaky`);
    if (skipped) parts.push(`${skipped} skipped`);
    console.log(`${parts.join(', ')} (${result.status})`);
  }
}
