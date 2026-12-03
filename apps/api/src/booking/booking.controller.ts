import { Body, Controller, Get, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import {
  type Availability,
  type AvailabilityQuery,
  AvailabilityQuerySchema,
  BookingPublicIdSchema,
  type CreateBookingRequest,
  CreateBookingRequestSchema,
  type CreateBookingResponse,
  type PublicBooking,
  type Slots,
  type SlotsQuery,
  SlotsQuerySchema,
} from '@selfbook/contracts';
import type { Request } from 'express';

import { Public } from '../auth/access.decorators';
import { BookingAvailabilityService } from './booking-availability.service';
import { BookingService } from './booking.service';

/** Public slot lookups are cheap but unauthenticated: limited per IP. */
export const SLOTS_RATE_LIMIT = { limit: 60, ttl: 60_000 };

/**
 * Booking attempts per IP, successful or not, against brute force (spec §8). Successful
 * bookings have their own, lower limit (`BookingIpLimiter`, 5 per hour).
 */
export const BOOKING_ATTEMPTS_RATE_LIMIT = { limit: 20, ttl: 60 * 60_000 };

/** Guest booking flow on the landing (spec §7). */
@Controller('booking')
@UseGuards(ThrottlerGuard)
@Throttle({ default: SLOTS_RATE_LIMIT })
export class PublicBookingController {
  constructor(
    private readonly availability: BookingAvailabilityService,
    private readonly bookings: BookingService,
  ) {}

  @Get('availability')
  @Public()
  getAvailability(
    @Query({ schema: AvailabilityQuerySchema }) query: AvailabilityQuery,
  ): Promise<Availability> {
    return this.availability.availability(query.serviceId, query.month);
  }

  @Get('slots')
  @Public()
  getSlots(@Query({ schema: SlotsQuerySchema }) query: SlotsQuery): Promise<Slots> {
    return this.availability.slots(query.serviceId, query.date);
  }

  @Post()
  @Public()
  @Throttle({ default: BOOKING_ATTEMPTS_RATE_LIMIT })
  create(
    @Body({ schema: CreateBookingRequestSchema }) body: CreateBookingRequest,
    @Req() req: Request,
  ): Promise<CreateBookingResponse> {
    return this.bookings.createGuestBooking(body, req.ip ?? 'unknown');
  }

  @Get('public/:publicId')
  @Public()
  getPublic(
    @Param('publicId', { schema: BookingPublicIdSchema }) publicId: string,
  ): Promise<PublicBooking> {
    return this.bookings.publicBooking(publicId);
  }
}
