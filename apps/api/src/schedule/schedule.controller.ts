import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  type DayOffInput,
  DayOffInputSchema,
  type DaysOff,
  LocalDateSchema,
  type PublicOpeningHours,
  type TimeBlock,
  type TimeBlockInput,
  TimeBlockInputSchema,
  type TimeBlockList,
  type TimeBlockRange,
  TimeBlockRangeSchema,
  type TimeBlockUpdate,
  TimeBlockUpdateSchema,
  type WorkingHours,
  WorkingHoursSchema,
} from '@selfbook/contracts';
import { z } from 'zod';

import { Public, RequirePermission } from '../auth/access.decorators';
import { type AuthContext, CurrentAuth } from '../auth/auth-context';
import { ScheduleService } from './schedule.service';

const IdSchema = z.uuid();
const MANAGE = 'schedule:manage' as const;

/** Landing-facing opening hours. */
@Controller('schedule')
export class PublicScheduleController {
  constructor(private readonly schedule: ScheduleService) {}

  @Get('public')
  @Public()
  getPublic(): Promise<PublicOpeningHours> {
    return this.schedule.publicOpeningHours();
  }
}

/** Working hours and days off in the admin panel (spec §3). */
@Controller('admin/schedule')
export class AdminScheduleController {
  constructor(private readonly schedule: ScheduleService) {}

  @Get('working-hours')
  @RequirePermission(MANAGE)
  getWorkingHours(): Promise<WorkingHours> {
    return this.schedule.getWorkingHours();
  }

  @Put('working-hours')
  @RequirePermission(MANAGE)
  setWorkingHours(@Body({ schema: WorkingHoursSchema }) body: WorkingHours): Promise<WorkingHours> {
    return this.schedule.setWorkingHours(body);
  }

  @Get('days-off')
  @RequirePermission(MANAGE)
  listDaysOff(): Promise<DaysOff> {
    return this.schedule.listDaysOff();
  }

  @Post('days-off')
  @RequirePermission(MANAGE)
  @HttpCode(HttpStatus.OK)
  addDayOff(@Body({ schema: DayOffInputSchema }) body: DayOffInput): Promise<DaysOff> {
    return this.schedule.addDayOff(body.date);
  }

  @Delete('days-off/:date')
  @RequirePermission(MANAGE)
  removeDayOff(@Param('date', { schema: LocalDateSchema }) date: string): Promise<DaysOff> {
    return this.schedule.removeDayOff(date);
  }
}

/** Ad-hoc time blocks; their calendar UI comes in ticket 13. */
@Controller('admin/time-blocks')
export class AdminTimeBlocksController {
  constructor(private readonly schedule: ScheduleService) {}

  @Get()
  @RequirePermission(MANAGE)
  async list(
    @Query({ schema: TimeBlockRangeSchema }) range: TimeBlockRange,
  ): Promise<TimeBlockList> {
    return { items: await this.schedule.listTimeBlocks(range) };
  }

  @Post()
  @RequirePermission(MANAGE)
  create(
    @Body({ schema: TimeBlockInputSchema }) body: TimeBlockInput,
    @CurrentAuth() auth: AuthContext,
  ): Promise<TimeBlock> {
    return this.schedule.createTimeBlock(body, auth.userId);
  }

  @Put(':id')
  @RequirePermission(MANAGE)
  update(
    @Param('id', { schema: IdSchema }) id: string,
    @Body({ schema: TimeBlockUpdateSchema }) body: TimeBlockUpdate,
  ): Promise<TimeBlock> {
    return this.schedule.updateTimeBlock(id, body);
  }

  @Delete(':id')
  @RequirePermission(MANAGE)
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Param('id', { schema: IdSchema }) id: string): Promise<void> {
    return this.schedule.deleteTimeBlock(id);
  }
}
