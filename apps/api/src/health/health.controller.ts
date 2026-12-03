import { Controller, Get, HttpCode, HttpStatus, Res } from '@nestjs/common';
import type { HealthLiveResponse, HealthSystemResponse } from '@selfbook/contracts';
import { HealthLiveResponseSchema, HealthSystemResponseSchema } from '@selfbook/contracts';
import type { Response } from 'express';

import { Public } from '../auth/access.decorators';
import { HealthService } from './health.service';

@Controller('health')
@Public()
export class HealthController {
  constructor(private readonly health: HealthService) {}

  /** Process is alive. No dependencies — used by the Docker healthcheck. */
  @Get('live')
  @HttpCode(HttpStatus.OK)
  live(): HealthLiveResponse {
    return HealthLiveResponseSchema.parse({ status: 'ok' });
  }

  /**
   * Overall system status; 503 when `down` (spec §17).
   * Public callers get the overall status only; per-module details for admins come with auth.
   */
  @Get('system')
  async system(@Res({ passthrough: true }) res: Response): Promise<HealthSystemResponse> {
    const { status } = await this.health.system();
    res.status(status === 'down' ? HttpStatus.SERVICE_UNAVAILABLE : HttpStatus.OK);
    return HealthSystemResponseSchema.parse({ status });
  }
}
