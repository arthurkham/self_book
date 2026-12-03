import { Module } from '@nestjs/common';

import { SalonModule } from '../salon/salon.module';
import { BookingNotificationsService } from './booking-notifications.service';

/** Notifications (spec §3, §5.5): reacts to events, never called synchronously by Booking. */
@Module({
  imports: [SalonModule],
  providers: [BookingNotificationsService],
  exports: [BookingNotificationsService],
})
export class NotificationsModule {}
