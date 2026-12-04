import { Module } from '@nestjs/common';

import { AuditModule } from '../audit/audit.module';
import { ClientsController } from './clients.controller';
import { ClientsService } from './clients.service';

/** Clients (spec §6): list, card, blocking. CRM forms and client merge come in R2. */
@Module({
  imports: [AuditModule],
  controllers: [ClientsController],
  providers: [ClientsService],
  exports: [ClientsService],
})
export class ClientsModule {}
