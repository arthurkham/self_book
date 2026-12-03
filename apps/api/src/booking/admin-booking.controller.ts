import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query } from '@nestjs/common';
import {
  type AdminBooking,
  type AdminBookingList,
  type AdminBookingRangeQuery,
  AdminBookingRangeQuerySchema,
  type AdminCreateBooking,
  AdminCreateBookingSchema,
  type MoveBooking,
  MoveBookingSchema,
  type MovePreview,
  type MovePreviewRequest,
  MovePreviewRequestSchema,
  type BookingStatusChange,
  BookingStatusChangeSchema,
  type UnacknowledgedBookings,
} from '@selfbook/contracts';
import { z } from 'zod';

import { RequirePermission } from '../auth/access.decorators';
import { type AuthContext, CurrentAuth } from '../auth/auth-context';
import { AdminBookingService } from './admin-booking.service';
import { BookingMoveService } from './booking-move.service';
import { ManualBookingService } from './manual-booking.service';

const IdSchema = z.uuid();
const READ = 'booking:read:all' as const;
const UPDATE = 'booking:update:all' as const;
const CREATE = 'booking:create:all' as const;

/** Bookings in the admin panel: calendar, booking card, statuses, badge (spec §5, §9.1). */
@Controller('admin/bookings')
export class AdminBookingController {
  constructor(
    private readonly bookings: AdminBookingService,
    private readonly manual: ManualBookingService,
    private readonly mover: BookingMoveService,
  ) {}

  /** Manual booking from the calendar (ticket 14). */
  @Post()
  @RequirePermission(CREATE)
  create(
    @Body({ schema: AdminCreateBookingSchema }) body: AdminCreateBooking,
    @CurrentAuth() auth: AuthContext,
  ): Promise<AdminBooking> {
    return this.manual.create(body, auth.userId);
  }

  @Get()
  @RequirePermission(READ)
  list(
    @Query({ schema: AdminBookingRangeQuerySchema }) query: AdminBookingRangeQuery,
  ): Promise<AdminBookingList> {
    return this.bookings.list(query);
  }

  // Declared before `:id` so the path is not taken for an id.
  @Get('unacknowledged')
  @RequirePermission(READ)
  unacknowledged(): Promise<UnacknowledgedBookings> {
    return this.bookings.unacknowledged();
  }

  @Get(':id')
  @RequirePermission(READ)
  get(@Param('id', { schema: IdSchema }) id: string): Promise<AdminBooking> {
    return this.bookings.get(id);
  }

  @Post(':id/status')
  @RequirePermission(UPDATE)
  @HttpCode(HttpStatus.OK)
  changeStatus(
    @Param('id', { schema: IdSchema }) id: string,
    @Body({ schema: BookingStatusChangeSchema }) body: BookingStatusChange,
    @CurrentAuth() auth: AuthContext,
  ): Promise<AdminBooking> {
    return this.bookings.changeStatus(id, body, auth.userId);
  }

  /** What moving the booking would do (ticket 15); changes nothing. */
  @Post(':id/move/preview')
  @RequirePermission(UPDATE)
  @HttpCode(HttpStatus.OK)
  movePreview(
    @Param('id', { schema: IdSchema }) id: string,
    @Body({ schema: MovePreviewRequestSchema }) body: MovePreviewRequest,
  ): Promise<MovePreview> {
    return this.mover.preview(id, body.startsAt);
  }

  @Post(':id/move')
  @RequirePermission(UPDATE)
  @HttpCode(HttpStatus.OK)
  move(
    @Param('id', { schema: IdSchema }) id: string,
    @Body({ schema: MoveBookingSchema }) body: MoveBooking,
  ): Promise<AdminBooking> {
    return this.mover.move(id, body);
  }

  @Post(':id/acknowledge')
  @RequirePermission(UPDATE)
  @HttpCode(HttpStatus.NO_CONTENT)
  acknowledge(@Param('id', { schema: IdSchema }) id: string): Promise<void> {
    return this.bookings.acknowledge(id);
  }
}
