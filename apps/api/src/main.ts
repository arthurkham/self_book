import 'reflect-metadata';

import { NestFactory } from '@nestjs/core';

import { AppModule } from './app.module';
import { configureApp } from './bootstrap';
import { parseEnv } from './config/env';
import { loadLocalEnv } from './config/load-local-env';

async function bootstrap(): Promise<void> {
  loadLocalEnv();
  const env = parseEnv();
  const app = await NestFactory.create(AppModule.register(env), { bufferLogs: true });
  configureApp(app);
  await app.listen(env.PORT, '0.0.0.0');
}

void bootstrap();
