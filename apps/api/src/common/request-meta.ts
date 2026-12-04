import { isIP } from 'node:net';

import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';

/** Where a request came from: stored on sessions and security events. */
export interface RequestMeta {
  ip: string | null;
  userAgent: string | null;
}

export const USER_AGENT_MAX = 512;

/** The client IP (`X-Forwarded-For` from Caddy) only if it is an address, and a bounded User-Agent. */
export function requestMeta(req: Pick<Request, 'ip' | 'headers'>): RequestMeta {
  return {
    ip: req.ip && isIP(req.ip) ? req.ip : null,
    userAgent: req.headers['user-agent']?.slice(0, USER_AGENT_MAX) ?? null,
  };
}

/** Injects the `RequestMeta` of the current request. */
export const ReqMeta = createParamDecorator((_: unknown, ctx: ExecutionContext): RequestMeta =>
  requestMeta(ctx.switchToHttp().getRequest<Request>()),
);
