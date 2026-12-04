import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module';
import { AuthModule } from '../auth/auth.module';
import { CleanupService } from './cleanup.service';

/** Periodic housekeeping jobs (ADR-0005). */
@Module({
  imports: [AuditModule, AuthModule],
  providers: [CleanupService],
  exports: [CleanupService],
})
export class MaintenanceModule {}
