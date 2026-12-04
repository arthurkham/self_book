import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';

import { AuditModule } from '../audit/audit.module';
import { FieldEncryption } from '../crypto/field-encryption';
import { SalonModule } from '../salon/salon.module';
import { AccountSecurityService } from './account-security.service';
import { AuthController } from './auth.controller';
import { AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';
import { BootstrapAdminService } from './bootstrap-admin.service';
import { CLOCK, systemClock } from './clock';
import { OriginGuard } from './origin.guard';
import { PasswordService } from './password.service';
import { SecondFactorLimits } from './second-factor-limits';
import { SecurityAlertsService } from './security-alerts.service';
import { SessionService } from './session.service';
import { TotpLabels } from './totp-labels';

/**
 * Core/Auth (spec §2): SUPER_ADMIN bootstrap, login with its stages (password change, TOTP,
 * recovery codes; ADR-0004), recovery-code login and second-factor changes from the settings
 * (ADR-0005), server-side sessions and the global access guards.
 * Guard order: Origin check first, then session + stage + permission.
 */
@Module({
  imports: [
    // In-memory storage: single API instance (spec §8). Limits are set per route with @Throttle.
    ThrottlerModule.forRoot([{ name: 'default', ttl: 60_000, limit: 100 }]),
    SalonModule,
    AuditModule,
  ],
  controllers: [AuthController],
  providers: [
    PasswordService,
    SessionService,
    SecurityAlertsService,
    FieldEncryption,
    { provide: CLOCK, useValue: systemClock },
    SecondFactorLimits,
    TotpLabels,
    AuthService,
    AccountSecurityService,
    BootstrapAdminService,
    { provide: APP_GUARD, useClass: OriginGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
  exports: [PasswordService, SessionService, FieldEncryption],
})
export class AuthModule {}
