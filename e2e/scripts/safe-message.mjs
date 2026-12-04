// What of a failed test's message may be shown in CI: the screens of the `setup` and `recovery`
// projects hold recovery codes and TOTP keys, and Playwright's error text can quote page text,
// field values and downloaded files ("Received string: ...").
import { stripVTControlCharacters } from 'node:util';

const MAX_LINES = 8;
const MAX_LINE_LENGTH = 300;

/**
 * Keeps the matcher line and, for URL matchers only, the expected and received values. Other
 * received values (element text, field values) can hold secrets, and the call log is dropped.
 */
export function safeMessage(message = '') {
  const lines = stripVTControlCharacters(message).split('\n');
  const urlMatcher = /toHaveURL/.test(lines[0] ?? '');
  const kept = [];
  for (const line of lines) {
    if (/^\s*Call log:/.test(line)) break;
    if (kept.length > 0 && !(urlMatcher && /^\s*(Expected|Received)\b/.test(line))) continue;
    // A query string can carry a token (reset links): paths only.
    kept.push(line.replace(/\?[^\s"')]*/g, '?…').slice(0, MAX_LINE_LENGTH));
    if (kept.length === MAX_LINES) break;
  }
  return kept.join('\n');
}
