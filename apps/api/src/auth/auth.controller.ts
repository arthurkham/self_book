import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { LoginRequestSchema, MeResponseSchema } from '@selfbook/contracts';
import type { LoginRequest, MeResponse } from '@selfbook/contracts';
import type { Request, Response } from 'express';

import { ENV, type Env } from '../config/env';
import { AuthenticatedOnly, Public } from './access.decorators';
import { type AuthContext, CurrentAuth } from './auth-context';
import { AuthService } from './auth.service';
import { clearSessionCookie, setSessionCookie } from './session-cookie';
import { SessionService } from './session.service';
import { readSessionToken } from './session-token';

/** Login attempts per client IP (spec §6 hardening). */
export const LOGIN_RATE_LIMIT = { limit: 10, ttl: 15 * 60_000 } as const;

@Controller('auth')
export class AuthController {
  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly auth: AuthService,
    private readonly sessions: SessionService,
  ) {}

  @Post('login')
  @Public()
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: LOGIN_RATE_LIMIT })
  @HttpCode(HttpStatus.OK)
  async login(
    @Body({ schema: LoginRequestSchema }) body: LoginRequest,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<MeResponse> {
    // Logging in again replaces the current session (new id on every login).
    const previous = readSessionToken(req.headers.cookie);
    if (previous) await this.sessions.revokeToken(previous);

    const { session, user } = await this.auth.login(body, {
      userAgent: req.headers['user-agent'],
      ip: req.ip,
    });
    setSessionCookie(res, this.env, session.token, session.expiresAt);
    return MeResponseSchema.parse({ user });
  }

  /** Idempotent: always clears the cookie, deletes the session if there is one. */
  @Post('logout')
  @Public()
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    const token = readSessionToken(req.headers.cookie);
    if (token) await this.sessions.revokeToken(token);
    clearSessionCookie(res, this.env);
  }

  @Get('me')
  @AuthenticatedOnly()
  me(@CurrentAuth() auth: AuthContext): MeResponse {
    return MeResponseSchema.parse({
      user: {
        id: auth.userId,
        email: auth.email,
        isSuperAdmin: auth.isSuperAdmin,
        mustChangePassword: auth.mustChangePassword,
      },
    });
  }
}
