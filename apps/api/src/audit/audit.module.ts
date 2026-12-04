import { Module } from '@nestjs/common';

import { AuditService } from './audit.service';

/** Security audit (spec §2.5): modules write their events here. Viewer and business audit: R2. */
@Module({
  providers: [AuditService],
  exports: [AuditService],
})
export class AuditModule {}
