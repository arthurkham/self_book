import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  type ClientBlockInput,
  ClientBlockInputSchema,
  type ClientCard,
  type ClientList,
  type ClientSearchQuery,
  ClientSearchQuerySchema,
  type ClientUpdate,
  ClientUpdateSchema,
} from '@selfbook/contracts';
import { z } from 'zod';

import { RequirePermission } from '../auth/access.decorators';
import { type AuthContext, CurrentAuth } from '../auth/auth-context';
import { ReqMeta, type RequestMeta } from '../common/request-meta';
import { ClientsService } from './clients.service';

const IdSchema = z.uuid();
const READ = 'client:read:all' as const;
const UPDATE = 'client:update:all' as const;

/** Clients in the admin panel (spec §6). The search is reused by manual booking (ticket 14). */
@Controller('admin/clients')
export class ClientsController {
  constructor(private readonly clients: ClientsService) {}

  @Get()
  @RequirePermission(READ)
  search(
    @Query({ schema: ClientSearchQuerySchema }) query: ClientSearchQuery,
  ): Promise<ClientList> {
    return this.clients.search(query);
  }

  @Get(':id')
  @RequirePermission(READ)
  card(@Param('id', { schema: IdSchema }) id: string): Promise<ClientCard> {
    return this.clients.card(id);
  }

  /** Edit name, phone and email (ticket 14a). */
  @Put(':id')
  @RequirePermission(UPDATE)
  update(
    @Param('id', { schema: IdSchema }) id: string,
    @Body({ schema: ClientUpdateSchema }) body: ClientUpdate,
  ): Promise<ClientCard> {
    return this.clients.update(id, body);
  }

  @Post(':id/block')
  @RequirePermission(UPDATE)
  @HttpCode(HttpStatus.OK)
  block(
    @Param('id', { schema: IdSchema }) id: string,
    @Body({ schema: ClientBlockInputSchema }) body: ClientBlockInput,
    @CurrentAuth() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ): Promise<ClientCard> {
    return this.clients.block(id, body.reason, auth.userId, meta);
  }

  @Post(':id/unblock')
  @RequirePermission(UPDATE)
  @HttpCode(HttpStatus.OK)
  unblock(
    @Param('id', { schema: IdSchema }) id: string,
    @CurrentAuth() auth: AuthContext,
    @ReqMeta() meta: RequestMeta,
  ): Promise<ClientCard> {
    return this.clients.unblock(id, auth.userId, meta);
  }
}
