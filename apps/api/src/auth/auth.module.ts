import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';

import { AuthController } from './auth.controller';
import { AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';
import { BootstrapAdminService } from './bootstrap-admin.service';
import { OriginGuard } from './origin.guard';
import { PasswordService } from './password.service';
import { SessionService } from './session.service';

/**
 * Core/Auth (spec §2): SUPER_ADMIN bootstrap, password login, server-side sessions and
 * the global access guards. Guard order: Origin check first, then session + permission.
 */
@Module({
  imports: [
    // In-memory storage: single API instance (spec §8). Limits are set per route with @Throttle.
    ThrottlerModule.forRoot([{ name: 'default', ttl: 60_000, limit: 100 }]),
  ],
  controllers: [AuthController],
  providers: [
    PasswordService,
    SessionService,
    AuthService,
    BootstrapAdminService,
    { provide: APP_GUARD, useClass: OriginGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
  exports: [PasswordService, SessionService],
})
export class AuthModule {}
