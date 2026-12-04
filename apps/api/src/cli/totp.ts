import { toString as qrToString } from 'qrcode';

import { TOTP_PERIOD_SECONDS, totpCode, totpUri } from '../auth/totp';
import { parseEnv } from '../config/env';
import { loadLocalEnv } from '../config/load-local-env';

/**
 * `pnpm totp [--qr]` / `./scripts/demo.sh totp [--qr]`: the current two-factor code of the
 * pre-configured admin, or its QR code for an authenticator app (ADR-0004). Works only where
 * `BOOTSTRAP_ADMIN_TOTP_SECRET` is accepted at all: `parseEnv` refuses it outside the local,
 * demo and e2e profiles.
 */
async function main(): Promise<void> {
  loadLocalEnv();
  const env = parseEnv(process.env);
  const secret = env.BOOTSTRAP_ADMIN_TOTP_SECRET;
  if (!secret) {
    throw new Error(
      'BOOTSTRAP_ADMIN_TOTP_SECRET is not set: this environment has no pre-set admin',
    );
  }

  if (process.argv.includes('--qr')) {
    // The QR holds the secret: show it to a person, never write it into a file or a CI log.
    if (!process.stdout.isTTY) throw new Error('--qr works only in an interactive terminal');
    const account = env.BOOTSTRAP_ADMIN_EMAIL ?? 'admin';
    const uri = totpUri(secret, `selfbook ${env.APP_PROFILE}`, account);
    console.log(await qrToString(uri, { type: 'terminal', small: true }));
    console.log(`Scan with an authenticator app to add ${account}.`);
    return;
  }

  const now = Date.now();
  const left = TOTP_PERIOD_SECONDS - (Math.floor(now / 1000) % TOTP_PERIOD_SECONDS);
  console.log(`${totpCode(secret, now)}  (new code in ${left} s)`);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
