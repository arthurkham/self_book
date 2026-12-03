import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';

/** The authenticated user and session, attached to the request by `AuthGuard`. */
export interface AuthContext {
  userId: string;
  email: string;
  isSuperAdmin: boolean;
  mustChangePassword: boolean;
  sessionIdHash: string;
}

export type AuthenticatedRequest = Request & { auth?: AuthContext };

/** Injects the current `AuthContext`. Only valid on routes that require authentication. */
export const CurrentAuth = createParamDecorator(
  (_: unknown, ctx: ExecutionContext): AuthContext => {
    const auth = ctx.switchToHttp().getRequest<AuthenticatedRequest>().auth;
    if (!auth) throw new Error('CurrentAuth used on a route without authentication');
    return auth;
  },
);
