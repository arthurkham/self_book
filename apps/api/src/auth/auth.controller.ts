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
  type RecoveryCodeRequest,
  RecoveryCodeRequestSchema,
  type RecoveryCodesConfirmRequest,
  RecoveryCodesConfirmRequestSchema,
  type RecoveryCodesResponse,
  type RecoveryCodesStatusResponse,
  type SettingsPasswordChangeRequest,
  SettingsPasswordChangeRequestSchema,
  type StageResponse,
  type TotpCodeRequest,
  TotpCodeRequestSchema,
  type TotpReplaceStartRequest,
  TotpReplaceStartRequestSchema,
  type TotpSetupStartResponse,
} from '@selfbook/contracts';
import type { Request, Response } from 'express';

import { ReqMeta, type RequestMeta } from '../common/request-meta';
import { ENV, type Env } from '../config/env';
import { AccountSecurityService } from './account-security.service';
import { AllowStage, AuthenticatedOnly, Public } from './access.decorators';
import { type AuthContext, CurrentAuth } from './auth-context';
import { SessionClosedException } from './auth-errors';
import { AuthService, type StepResult } from './auth.service';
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
    private readonly account: AccountSecurityService,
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

  /**
   * The session's stage in any stage; once it is `FULL` also the login email, the login method
   * and the recovery codes left.
   */
  @Get('me')
  @AllowStage('PASSWORD_CHANGE', 'TOTP_SETUP', 'RECOVERY_CODES', 'TOTP_VERIFY', 'FULL')
  @Header('Cache-Control', 'no-store')
  me(@CurrentAuth() auth: AuthContext): Promise<MeResponse> {
    return this.auth.me(auth);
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

  /**
   * Settings › Security: changes the password after the current one is checked again. The other
   * sessions are revoked and this one gets a new id (the cookie is replaced after the commit).
   */
  @Post('password/change')
  @AuthenticatedOnly()
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  changePasswordInSettings(
    @Body({ schema: SettingsPasswordChangeRequestSchema }) body: SettingsPasswordChangeRequest,
    @CurrentAuth() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StageResponse> {
    return this.step(res, () => this.account.changePassword(auth, body, meta));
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

  /** A recovery code instead of the TOTP code (ADR-0005). */
  @Post('recovery-codes/use')
  @AllowStage('TOTP_VERIFY')
  @HttpCode(HttpStatus.OK)
  useRecoveryCode(
    @Body({ schema: RecoveryCodeRequestSchema }) body: RecoveryCodeRequest,
    @CurrentAuth() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StageResponse> {
    return this.step(res, () => this.auth.useRecoveryCode(auth, body.code, meta));
  }

  @Get('recovery-codes/status')
  @AllowStage('RECOVERY_CODES')
  @Header('Cache-Control', 'no-store')
  recoveryCodesStatus(@CurrentAuth() auth: AuthContext): Promise<RecoveryCodesStatusResponse> {
    return this.auth.recoveryCodesStatus(auth);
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
    return this.step(res, () =>
      this.auth.confirmRecoveryCodes(auth, body.batchId, body.saved, meta),
    );
  }

  /**
   * Settings › Security: starts replacing the authenticator (ADR-0005). Answers the draft secret
   * of the new one; never cached.
   */
  @Post('totp/replace/start')
  @AuthenticatedOnly()
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  startTotpReplacement(
    @Body({ schema: TotpReplaceStartRequestSchema }) body: TotpReplaceStartRequest,
    @CurrentAuth() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
    @Res({ passthrough: true }) res: Response,
  ): Promise<TotpSetupStartResponse> {
    return this.closing(res, () =>
      this.account.startReplacement(
        auth,
        { currentPassword: body.currentPassword, code: body.code },
        meta,
      ),
    );
  }

  /** The first code of the new authenticator: activates it, continues at `RECOVERY_CODES`. */
  @Post('totp/replace')
  @AuthenticatedOnly()
  @HttpCode(HttpStatus.OK)
  finishTotpReplacement(
    @Body({ schema: TotpCodeRequestSchema }) body: TotpCodeRequest,
    @CurrentAuth() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StageResponse> {
    return this.step(res, () => this.account.finishReplacement(auth, body.code, meta));
  }

  /** Settings › Security: a new set of recovery codes, after a code of the current authenticator. */
  @Post('recovery-codes/reissue')
  @AuthenticatedOnly()
  @HttpCode(HttpStatus.OK)
  reissueRecoveryCodes(
    @Body({ schema: TotpCodeRequestSchema }) body: TotpCodeRequest,
    @CurrentAuth() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StageResponse> {
    return this.step(res, () => this.account.startReissue(auth, body.code, meta));
  }

  /**
   * Runs a step; a finished login replaces the cookie (the transaction has committed by now),
   * a session closed after too many wrong codes clears it.
   */
  private async step(res: Response, run: () => Promise<StepResult>): Promise<StageResponse> {
    const result = await this.closing(res, run);
    if (result.session) {
      setSessionCookie(res, this.env, result.session.token, result.session.expiresAt);
    }
    return { stage: result.stage };
  }

  /** Runs `run`; a session closed after too many wrong attempts clears the cookie. */
  private async closing<T>(res: Response, run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (err) {
      if (err instanceof SessionClosedException) clearSessionCookie(res, this.env);
      throw err;
    }
  }
}
