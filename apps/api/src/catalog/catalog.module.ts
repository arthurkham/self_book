import { Module } from '@nestjs/common';

import { AdminCatalogController, PublicCatalogController } from './catalog.controller';
import { CatalogService } from './catalog.service';

/** Catalog/Landing: services and categories. The booking module reads services via the service. */
@Module({
  controllers: [PublicCatalogController, AdminCatalogController],
  providers: [CatalogService],
  exports: [CatalogService],
})
export class CatalogModule {}
