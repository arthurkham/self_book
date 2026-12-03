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
  type AdminCatalog,
  type PublicCatalog,
  type Reorder,
  ReorderSchema,
  type Service,
  type ServiceCategory,
  type ServiceCategoryInput,
  ServiceCategoryInputSchema,
  type ServiceInput,
  ServiceInputSchema,
} from '@selfbook/contracts';
import { z } from 'zod';

import { Public, RequirePermission } from '../auth/access.decorators';
import { CatalogService } from './catalog.service';

const IdSchema = z.uuid();
// eslint-disable-next-line no-useless-assignment -- read by the @Query() decorator below
const MoveServicesSchema = z
  .enum(['true', 'false'])
  .optional()
  .transform((v) => v === 'true');

const MANAGE = 'catalog:services:manage' as const;

@Controller('catalog')
export class PublicCatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Get('public')
  @Public()
  getPublic(): Promise<PublicCatalog> {
    return this.catalog.publicCatalog();
  }
}

@Controller('admin')
export class AdminCatalogController {
  constructor(private readonly catalog: CatalogService) {}

  @Get('catalog')
  @RequirePermission(MANAGE)
  getAll(): Promise<AdminCatalog> {
    return this.catalog.adminCatalog();
  }

  // Static routes are declared before `:id` routes so `order` is never taken for an id.
  @Put('services/order')
  @RequirePermission(MANAGE)
  @HttpCode(HttpStatus.NO_CONTENT)
  reorderServices(@Body({ schema: ReorderSchema }) body: Reorder): Promise<void> {
    return this.catalog.reorderServices(body.ids);
  }

  @Post('services')
  @RequirePermission(MANAGE)
  createService(@Body({ schema: ServiceInputSchema }) body: ServiceInput): Promise<Service> {
    return this.catalog.createService(body);
  }

  @Put('services/:id')
  @RequirePermission(MANAGE)
  updateService(
    @Param('id', { schema: IdSchema }) id: string,
    @Body({ schema: ServiceInputSchema }) body: ServiceInput,
  ): Promise<Service> {
    return this.catalog.updateService(id, body);
  }

  @Post('services/:id/archive')
  @RequirePermission(MANAGE)
  @HttpCode(HttpStatus.OK)
  archiveService(@Param('id', { schema: IdSchema }) id: string): Promise<Service> {
    return this.catalog.archiveService(id);
  }

  @Post('services/:id/unarchive')
  @RequirePermission(MANAGE)
  @HttpCode(HttpStatus.OK)
  unarchiveService(@Param('id', { schema: IdSchema }) id: string): Promise<Service> {
    return this.catalog.unarchiveService(id);
  }

  @Put('service-categories/order')
  @RequirePermission(MANAGE)
  @HttpCode(HttpStatus.NO_CONTENT)
  reorderCategories(@Body({ schema: ReorderSchema }) body: Reorder): Promise<void> {
    return this.catalog.reorderCategories(body.ids);
  }

  @Post('service-categories')
  @RequirePermission(MANAGE)
  createCategory(
    @Body({ schema: ServiceCategoryInputSchema }) body: ServiceCategoryInput,
  ): Promise<ServiceCategory> {
    return this.catalog.createCategory(body);
  }

  @Put('service-categories/:id')
  @RequirePermission(MANAGE)
  updateCategory(
    @Param('id', { schema: IdSchema }) id: string,
    @Body({ schema: ServiceCategoryInputSchema }) body: ServiceCategoryInput,
  ): Promise<ServiceCategory> {
    return this.catalog.updateCategory(id, body);
  }

  /** 409 CATEGORY_NOT_EMPTY unless `?moveServices=true` (the admin confirmed the dialog). */
  @Delete('service-categories/:id')
  @RequirePermission(MANAGE)
  @HttpCode(HttpStatus.NO_CONTENT)
  deleteCategory(
    @Param('id', { schema: IdSchema }) id: string,
    @Query('moveServices', { schema: MoveServicesSchema }) moveServices: boolean,
  ): Promise<void> {
    return this.catalog.deleteCategory(id, moveServices);
  }
}
