// Error details that are safe to log (spec §16: no PII in logs, ticket 15b).
//
// Error messages are never logged: Drizzle puts the SQL parameters into its message
// (`Failed query: …\nparams: Anna Nowak,+48500100200,…`), and pg puts row values into `detail`
// (`Key (phone)=(+48500100200) already exists.`). Only an allowlist of fields is kept: the
// error class, the SQLSTATE, the constraint name, the system or SMTP codes and the stack frames
// (`at …` lines).

export interface SafeErrorFields {
  errorClass: string;
  /** Class of the innermost wrapped error (`cause`), when there is one. */
  causeClass?: string;
  sqlState?: string;
  constraint?: string;
  /** Node or library code such as `ECONNREFUSED` or `EENVELOPE`. */
  errorCode?: string;
  /** SMTP reply code (nodemailer `responseCode`); never the reply text, which can name people. */
  smtpCode?: number;
  /** Stack frames only: the first stack lines repeat the message and are dropped. */
  frames: string[];
}

const MAX_DEPTH = 5;
const MAX_FRAMES = 15;
const SQLSTATE = /^[0-9A-Z]{5}$/;
/** Checked first: `EAUTH` or `EPIPE` have the shape of a SQLSTATE, and no SQLSTATE looks so. */
const ERROR_CODE = /^E[A-Z_]{2,30}$/;
/** Constraint and index names are identifiers we define; anything else is not trusted. */
const IDENTIFIER = /^[a-z_][a-z0-9_]{0,62}$/;

function className(err: unknown): string {
  if (err instanceof Error) return err.constructor?.name || err.name || 'Error';
  return err === null ? 'null' : typeof err;
}

const isSmtpCode = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 200 && value <= 599;

export function safeErrorFields(err: unknown): SafeErrorFields {
  const fields: SafeErrorFields = { errorClass: className(err), frames: [] };
  let e: unknown = err;
  for (let depth = 0; e && typeof e === 'object' && depth < MAX_DEPTH; depth++) {
    const { code, constraint, responseCode } = e as Record<string, unknown>;
    if (typeof code === 'string' && ERROR_CODE.test(code)) {
      fields.errorCode ??= code;
    } else if (!fields.sqlState && typeof code === 'string' && SQLSTATE.test(code)) {
      fields.sqlState = code;
    }
    if (!fields.smtpCode && isSmtpCode(responseCode)) fields.smtpCode = responseCode;
    if (!fields.constraint && typeof constraint === 'string' && IDENTIFIER.test(constraint)) {
      fields.constraint = constraint;
    }
    if (depth > 0) fields.causeClass = className(e);
    e = (e as { cause?: unknown }).cause;
  }
  if (err instanceof Error) fields.frames = stackFrames(err);
  return fields;
}

/**
 * The `at …` lines after the message. The stack starts with the message, and a line of a message
 * (a typed comment, an SMTP reply) can look like a frame, so only what follows it is read. When
 * the message is not found there (changed after the error was made), no frames are kept.
 */
function stackFrames(err: Error): string[] {
  if (typeof err.stack !== 'string') return [];
  let rest = err.stack;
  if (typeof err.message === 'string' && err.message !== '') {
    const at = rest.indexOf(err.message);
    if (at < 0) return [];
    rest = rest.slice(at + err.message.length);
  }
  return rest
    .split('\n')
    .filter((line) => /^\s+at /.test(line))
    .slice(0, MAX_FRAMES)
    .map((line) => line.trim());
}

/**
 * One log message: `<context>: <class> (cause …, SQLSTATE …, constraint …)` plus the frames.
 * `frames: false` leaves the stack out (errors whose text comes from outside, like SMTP replies).
 */
export function describeError(
  context: string,
  err: unknown,
  { frames = true }: { frames?: boolean } = {},
): string {
  const f = safeErrorFields(err);
  if (!frames) f.frames = [];
  const extra = [
    f.causeClass && `cause ${f.causeClass}`,
    f.sqlState && `SQLSTATE ${f.sqlState}`,
    f.constraint && `constraint ${f.constraint}`,
    f.errorCode && `code ${f.errorCode}`,
    f.smtpCode && `SMTP ${f.smtpCode}`,
  ].filter(Boolean);
  const head = `${context}: ${f.errorClass}${extra.length > 0 ? ` (${extra.join(', ')})` : ''}`;
  return [head, ...f.frames.map((frame) => `    ${frame}`)].join('\n');
}
