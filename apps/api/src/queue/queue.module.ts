import { Global, Module } from '@nestjs/common';

import { QueueService } from './queue.service';

/** Job queue / event bus on PostgreSQL (ADR-0001). Global: any module may publish events. */
@Global()
@Module({
  providers: [QueueService],
  exports: [QueueService],
})
export class QueueModule {}
