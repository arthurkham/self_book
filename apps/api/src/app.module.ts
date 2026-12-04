import { DynamicModule, Global, Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { LoggerModule } from 'nestjs-pino';

import { AuthModule } from './auth/auth.module';
import { BookingModule } from './booking/booking.module';
import { CatalogModule } from './catalog/catalog.module';
import { ClientsModule } from './clients/clients.module';
import { AllExceptionsFilter } from './common/http-exception.filter';
import { ENV, Env } from './config/env';
import { DbModule } from './db/db.module';
import { HealthModule } from './health/health.module';
import { MailerModule } from './mailer/mailer.module';
import { MaintenanceModule } from './maintenance/maintenance.module';
import { NotificationsModule } from './notifications/notifications.module';
import { QueueModule } from './queue/queue.module';
import { buildLoggerParams } from './logging/logger.config';
import { SalonModule } from './salon/salon.module';
import { ScheduleModule } from './schedule/schedule.module';

@Global()
@Module({})
class EnvModule {
  static register(env: Env): DynamicModule {
    return { module: EnvModule, providers: [{ provide: ENV, useValue: env }], exports: [ENV] };
  }
}

@Module({})
export class AppModule {
  /** Env is passed in explicitly so tests can build the app against a throwaway database. */
  static register(env: Env): DynamicModule {
    return {
      module: AppModule,
      imports: [
        EnvModule.register(env),
        LoggerModule.forRoot(buildLoggerParams(env)),
        DbModule,
        QueueModule,
        MailerModule,
        HealthModule,
        AuthModule,
        SalonModule,
        CatalogModule,
        ScheduleModule,
        BookingModule,
        ClientsModule,
        NotificationsModule,
        MaintenanceModule,
      ],
      providers: [{ provide: APP_FILTER, useClass: AllExceptionsFilter }],
    };
  }
}
