import { isAbsolute, join, relative, resolve } from 'node:path';

import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');

/**
 * Client overlay (spec §13): `OVERLAY_PATH` is a folder inside apps/web holding
 * `landing.config.ts`, `theme.css` and `assets/`. Defaults to the core overlay.
 * The Docker build copies the chosen overlay into apps/web/overlays/active.
 */
function overlayEntry(): string {
  const dir = resolve(__dirname, process.env.OVERLAY_PATH ?? 'overlays/default');
  const rel = relative(__dirname, dir);
  if (rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error(`OVERLAY_PATH must be inside apps/web, got ${dir}`);
  }
  return `./${join(rel, 'landing.config.ts')}`;
}

const nextConfig: NextConfig = {
  // Self-contained server bundle for the Docker image (infra/docker/Dockerfile.web).
  output: 'standalone',
  // Trace workspace packages from the monorepo root.
  outputFileTracingRoot: join(__dirname, '../..'),
  poweredByHeader: false,
  turbopack: {
    resolveAlias: { '@overlay': overlayEntry() },
  },
  sassOptions: {
    // `@use 'styles' as *;` from any .scss file loads src/styles (breakpoints, mixins).
    loadPaths: [join(__dirname, 'src')],
  },
};

export default withNextIntl(nextConfig);
