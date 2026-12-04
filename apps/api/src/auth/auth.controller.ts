import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import {
  type LoginRequest,
  LoginRequestSchema,
  type MeResponse,
  type PasswordChangeRequest,
  PasswordChangeRequestSchema,
  type RecoveryCodesConfirmRequest,
  RecoveryCodesConfirmRequestSchema,
  type RecoveryCodesResponse,
  type StageResponse,
  type TotpCodeRequest,
  TotpCodeRequestSchema,
  type TotpSetupStartResponse,
} from '@selfbook/contracts';
import type { Request, Response } from 'express';

import { ReqMeta, type RequestMeta } from '../common/request-meta';
import { ENV, type Env } from '../config/env';
import { AllowStage, AuthenticatedOnly, Public } from './access.decorators';
import { type AuthContext, CurrentAuth } from './auth-context';
import { AuthService, SessionClosedException, type StepResult } from './auth.service';
import { clearSessionCookie, setSessionCookie } from './session-cookie';
import { SessionService } from './session.service';
import { readSessionToken } from './session-token';

/** Login attempts per client IP (spec §6 hardening). */
export const LOGIN_RATE_LIMIT = { limit: 10, ttl: 15 * 60_000 } as const;

/**
 * Login and its stages (spec §2.2–2.3, ADR-0004). Each step answers `{ stage }`; when the login
 * finishes, the cookie is replaced with the new `FULL` session after its transaction committed.
 */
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
    @ReqMeta() meta: RequestMeta,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StageResponse> {
    // Logging in again replaces the current session (new id on every login).
    const previous = readSessionToken(req.headers.cookie);
    if (previous) await this.sessions.revokeToken(previous);

    const { stage, session } = await this.auth.login(body, meta);
    setSessionCookie(res, this.env, session.token, session.expiresAt);
    return { stage };
  }

  /** Idempotent: always clears the cookie, deletes the session if there is one. */
  @Post('logout')
  @Public()
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(
    @ReqMeta() meta: RequestMeta,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    const token = readSessionToken(req.headers.cookie);
    if (token) await this.auth.logout(token, meta);
    clearSessionCookie(res, this.env);
  }

  /** "Log out everywhere" (Settings › Security): every session, this one included. */
  @Post('logout-all')
  @AuthenticatedOnly()
  @HttpCode(HttpStatus.NO_CONTENT)
  async logoutEverywhere(
    @CurrentAuth() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.auth.logoutEverywhere(auth, meta);
    clearSessionCookie(res, this.env);
  }

  /** The session's stage in any stage; the login email only once it is `FULL`. */
  @Get('me')
  @AllowStage('PASSWORD_CHANGE', 'TOTP_SETUP', 'RECOVERY_CODES', 'TOTP_VERIFY', 'FULL')
  @Header('Cache-Control', 'no-store')
  me(@CurrentAuth() auth: AuthContext): MeResponse {
    return auth.stage === 'FULL' ? { stage: 'FULL', email: auth.email } : { stage: auth.stage };
  }

  @Post('password')
  @AllowStage('PASSWORD_CHANGE')
  @HttpCode(HttpStatus.OK)
  async changePassword(
    @Body({ schema: PasswordChangeRequestSchema }) body: PasswordChangeRequest,
    @CurrentAuth() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ): Promise<StageResponse> {
    return { stage: (await this.auth.changePassword(auth, body.newPassword, meta)).stage };
  }

  /** POST, not GET: it may create the draft secret (no creation on a prefetch). */
  @Post('totp/setup/start')
  @AllowStage('TOTP_SETUP')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  startTotpSetup(@CurrentAuth() auth: AuthContext): Promise<TotpSetupStartResponse> {
    return this.auth.startTotpSetup(auth);
  }

  @Post('totp/setup')
  @AllowStage('TOTP_SETUP')
  @HttpCode(HttpStatus.OK)
  confirmTotpSetup(
    @Body({ schema: TotpCodeRequestSchema }) body: TotpCodeRequest,
    @CurrentAuth() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StageResponse> {
    return this.step(res, () => this.auth.confirmTotpSetup(auth, body.code, meta));
  }

  @Post('totp/verify')
  @AllowStage('TOTP_VERIFY')
  @HttpCode(HttpStatus.OK)
  verifyTotp(
    @Body({ schema: TotpCodeRequestSchema }) body: TotpCodeRequest,
    @CurrentAuth() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StageResponse> {
    return this.step(res, () => this.auth.verifyTotp(auth, body.code, meta));
  }

  @Post('recovery-codes')
  @AllowStage('RECOVERY_CODES')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  issueRecoveryCodes(
    @CurrentAuth() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ): Promise<RecoveryCodesResponse> {
    return this.auth.issueRecoveryCodes(auth, meta);
  }

  @Post('recovery-codes/confirm')
  @AllowStage('RECOVERY_CODES')
  @HttpCode(HttpStatus.OK)
  confirmRecoveryCodes(
    @Body({ schema: RecoveryCodesConfirmRequestSchema }) body: RecoveryCodesConfirmRequest,
    @CurrentAuth() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StageResponse> {
    return this.step(res, () => this.auth.confirmRecoveryCodes(auth, body.batchId, meta));
  }

  /**
   * Runs a step; a finished login replaces the cookie (the transaction has committed by now),
   * a session closed after too many wrong codes clears it.
   */
  private async step(res: Response, run: () => Promise<StepResult>): Promise<StageResponse> {
    try {
      const result = await run();
      if (result.session) {
        setSessionCookie(res, this.env, result.session.token, result.session.expiresAt);
      }
      return { stage: result.stage };
    } catch (err) {
      if (err instanceof SessionClosedException) clearSessionCookie(res, this.env);
      throw err;
    }
  }
}
