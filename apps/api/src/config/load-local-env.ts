import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Loads the repo-root `.env` for local runs on the host (`pnpm dev`, `pnpm db:migrate`).
 * Containers get their environment from Docker Compose / Infisical, so the file is
 * simply absent there and nothing happens.
 */
export function loadLocalEnv(): void {
  const file = resolve(__dirname, '../../../../.env');
  if (existsSync(file)) {
    process.loadEnvFile(file);
  }
}
