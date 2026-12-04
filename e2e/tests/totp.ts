import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

import { Secret, TOTP } from 'otpauth';

import { TOTP_FILE } from './auth-files';

const PERIOD = 30;

/** The admin's secret, password and the last time step a code was used for (replays fail). */
interface TotpState {
  secret: string;
  password: string;
  lastStep: number;
}

const currentStep = () => Math.floor(Date.now() / 1000 / PERIOD);

function codeAt(secret: string, step: number): string {
  return new TOTP({ secret: Secret.fromBase32(secret), period: PERIOD }).generate({
    timestamp: step * PERIOD * 1000,
  });
}

export function saveCredentials(secret: string, password: string): void {
  mkdirSync(dirname(TOTP_FILE), { recursive: true });
  const state: TotpState = { secret, password, lastStep: 0 };
  writeFileSync(TOTP_FILE, JSON.stringify(state));
}

/**
 * Records a password the admin has now. Call it only after a login with that password went
 * through: the file is what every later test logs in with. The secret and the last step stay.
 */
export function savePassword(password: string): void {
  writeFileSync(TOTP_FILE, JSON.stringify({ ...load(), password }));
}

/** The password the admin has after the setup project. */
export function adminPassword(): string {
  return load().password;
}

function load(): TotpState {
  if (!existsSync(TOTP_FILE)) throw new Error('No TOTP secret: the setup project did not run');
  return JSON.parse(readFileSync(TOTP_FILE, 'utf8')) as TotpState;
}

/**
 * A code the API will accept: of a time step later than the last one used. The API takes one
 * step ahead, so this waits (at most one period) only when that step is used up too.
 */
export async function nextTotpCode(): Promise<string> {
  const state = load();
  const step = Math.max(currentStep(), state.lastStep + 1);
  while (step > currentStep() + 1) await new Promise((r) => setTimeout(r, 1_000));
  writeFileSync(TOTP_FILE, JSON.stringify({ ...state, lastStep: step }));
  return codeAt(state.secret, step);
}

/** Six digits that match none of the steps around now. */
export function wrongTotpCode(): string {
  const { secret } = load();
  const near = new Set([-1, 0, 1, 2].map((d) => codeAt(secret, currentStep() + d)));
  let code = 0;
  while (near.has(String(code).padStart(6, '0'))) code++;
  return String(code).padStart(6, '0');
}
