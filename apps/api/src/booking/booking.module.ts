import { Module } from '@nestjs/common';

import { CatalogModule } from '../catalog/catalog.module';
import { SalonModule } from '../salon/salon.module';
import { ScheduleModule } from '../schedule/schedule.module';
import { AdminBookingController } from './admin-booking.controller';
import { AdminChecksService } from './admin-checks.service';
import { AdminBookingService } from './admin-booking.service';
import { BookingAvailabilityService } from './booking-availability.service';
import { BookingIpLimiter } from './booking-ip-limiter';
import { BookingMoveService } from './booking-move.service';
import { PublicBookingController } from './booking.controller';
import { BookingService } from './booking.service';
import { ManualBookingService } from './manual-booking.service';

/** Booking core: slot availability, guest bookings, admin (manual) bookings and moves. */
@Module({
  imports: [CatalogModule, SalonModule, ScheduleModule],
  controllers: [PublicBookingController, AdminBookingController],
  providers: [
    AdminBookingService,
    AdminChecksService,
    BookingAvailabilityService,
    BookingService,
    ManualBookingService,
    BookingMoveService,
    // Plain class with defaults (5 bookings per hour); one instance per app.
    { provide: BookingIpLimiter, useFactory: () => new BookingIpLimiter() },
  ],
})
export class BookingModule {}
