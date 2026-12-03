import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthErrorCode } from '@selfbook/contracts';

import {
  AUTHENTICATED_ONLY,
  IS_PUBLIC,
  Permission,
  REQUIRED_PERMISSION,
} from './access.decorators';
import type { AuthContext, AuthenticatedRequest } from './auth-context';
import { SessionService } from './session.service';
import { readSessionToken } from './session-token';

/**
 * Global access guard: authentication (session cookie) + authorization (permission).
 * Deny by default — a route without `@Public`, `@AuthenticatedOnly` or `@RequirePermission`
 * is rejected and logged as a programming error.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  private readonly logger = new Logger(AuthGuard.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const permission = this.reflector.getAllAndOverride<Permission | undefined>(
      REQUIRED_PERMISSION,
      targets,
    );
    const authenticatedOnly = this.reflector.getAllAndOverride<boolean>(
      AUTHENTICATED_ONLY,
      targets,
    );
    if (!permission && !authenticatedOnly) {
      this.logger.error(
        `Route ${context.getClass().name}.${context.getHandler().name} declares no access rule; denied`,
      );
      throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Access denied' });
    }

    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const token = readSessionToken(req.headers.cookie);
    const auth = token ? await this.sessions.resolve(token) : null;
    if (!auth) {
      throw new UnauthorizedException({
        code: AuthErrorCode.Unauthenticated,
        message: 'Authentication required',
      });
    }
    req.auth = auth;

    if (permission && !hasPermission(auth, permission)) {
      throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Access denied' });
    }
    return true;
  }
}

/**
 * R1: SUPER_ADMIN bypasses all checks and nobody else holds permissions (spec §2.1).
 * R2 replaces this with a lookup of `permission` in the user's roles and overrides.
 */
export function hasPermission(auth: AuthContext, permission: Permission): boolean {
  void permission;
  return auth.isSuperAdmin;
}
