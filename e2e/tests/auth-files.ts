import { resolve } from 'node:path';

/** Written by the `setup` project, gitignored: the signed-in session and the TOTP secret. */
export const STATE_FILE = resolve(__dirname, '../.auth/admin.json');
export const TOTP_FILE = resolve(__dirname, '../.auth/totp.json');
