import { Module } from '@nestjs/common';

import { AdminSalonSettingsController, PublicSalonController } from './salon.controller';
import { SalonSettingsService } from './salon-settings.service';

/** Catalog/Landing: salon profile and settings. Other modules read settings via the service. */
@Module({
  controllers: [PublicSalonController, AdminSalonSettingsController],
  providers: [SalonSettingsService],
  exports: [SalonSettingsService],
})
export class SalonModule {}
