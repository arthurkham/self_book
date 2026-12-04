import { Module } from '@nestjs/common';

import { SalonModule } from '../salon/salon.module';
import { BookingNotificationsService } from './booking-notifications.service';
import { SecurityAlertNotificationsService } from './security-alert-notifications.service';

/** Notifications (spec §3, §5.5): reacts to events, never called synchronously by Booking. */
@Module({
  imports: [SalonModule],
  providers: [BookingNotificationsService, SecurityAlertNotificationsService],
  exports: [BookingNotificationsService, SecurityAlertNotificationsService],
})
export class NotificationsModule {}
