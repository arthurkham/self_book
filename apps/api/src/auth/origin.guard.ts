import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
} from '@nestjs/common';
import type { Request } from 'express';

import { ENV, type Env } from '../config/env';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** True if a request with this method and `Origin` header may proceed (CSRF defence, spec §2.3). */
export function isOriginAllowed(
  method: string,
  origin: string | undefined,
  appOrigin: string,
): boolean {
  if (SAFE_METHODS.has(method.toUpperCase())) return true;
  return origin === appOrigin;
}

/**
 * State-changing requests must come from our own origin. Browsers always send `Origin`
 * on non-GET requests, so a missing header is rejected too. Complements `SameSite=Strict`.
 */
@Injectable()
export class OriginGuard implements CanActivate {
  constructor(@Inject(ENV) private readonly env: Env) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request>();
    if (isOriginAllowed(req.method, req.headers.origin, this.env.APP_ORIGIN)) return true;
    throw new ForbiddenException({
      code: 'ORIGIN_MISMATCH',
      message: 'Cross-origin request rejected',
    });
  }
}
