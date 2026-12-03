import { Module } from '@nestjs/common';

import { SalonModule } from '../salon/salon.module';
import {
  AdminScheduleController,
  AdminTimeBlocksController,
  PublicScheduleController,
} from './schedule.controller';
import { ScheduleService } from './schedule.service';

/** Booking core: working hours, days off and time blocks. The slot engine reads them via the service. */
@Module({
  imports: [SalonModule],
  controllers: [PublicScheduleController, AdminScheduleController, AdminTimeBlocksController],
  providers: [ScheduleService],
  exports: [ScheduleService],
})
export class ScheduleModule {}
