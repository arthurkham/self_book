import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { LoginStage } from '@selfbook/contracts';
import type { Request } from 'express';

/** The authenticated user and session, attached to the request by `AuthGuard`. */
export interface AuthContext {
  userId: string;
  email: string;
  isSuperAdmin: boolean;
  /** Login stage of the session (spec §2.3); the guard lets only `FULL` through by default. */
  stage: LoginStage;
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
