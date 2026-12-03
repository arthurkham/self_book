import { Body, Controller, Get, Put } from '@nestjs/common';
import {
  type PublicSalon,
  type SalonSettings,
  type SalonSettingsUpdate,
  SalonSettingsUpdateSchema,
} from '@selfbook/contracts';

import { Public, RequirePermission } from '../auth/access.decorators';
import { type AuthContext, CurrentAuth } from '../auth/auth-context';
import { SalonSettingsService } from './salon-settings.service';

/** Landing-facing salon information. */
@Controller('salon')
export class PublicSalonController {
  constructor(private readonly settings: SalonSettingsService) {}

  @Get('public')
  @Public()
  getPublic(): Promise<PublicSalon> {
    return this.settings.getPublic();
  }
}

/** Salon profile & settings form in the admin panel (spec §9.3). */
@Controller('admin/salon-settings')
export class AdminSalonSettingsController {
  constructor(private readonly settings: SalonSettingsService) {}

  @Get()
  @RequirePermission('salon:settings:manage')
  get(): Promise<SalonSettings> {
    return this.settings.get();
  }

  @Put()
  @RequirePermission('salon:settings:manage')
  update(
    @Body({ schema: SalonSettingsUpdateSchema }) body: SalonSettingsUpdate,
    @CurrentAuth() auth: AuthContext,
  ): Promise<SalonSettings> {
    return this.settings.update(body, auth.userId);
  }
}
