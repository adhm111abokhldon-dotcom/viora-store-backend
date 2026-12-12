import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { ValidationPipe } from '@nestjs/common';

// The schema stores UTC instants in PostgreSQL timestamp columns.
process.env.TZ = 'UTC';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.setGlobalPrefix('api');
  const configuredOrigins =
    process.env.CORS_ORIGINS ??
    process.env.FRONTEND_URL ??
    'http://localhost:3000';
  app.enableCors({
    origin: configuredOrigins
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
  });
  await app.listen(4000);
}
void bootstrap();
