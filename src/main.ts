import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { ValidationPipe } from '@nestjs/common';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      
    }),
  );
  app.setGlobalPrefix('api');
  app.enableCors({ origin: 'http://localhost:3000' });
  await app.listen(4000);
}
void bootstrap();
