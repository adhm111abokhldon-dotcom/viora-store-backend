import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';

import { AdsService } from './ads.service.js';
import { AdsController } from './ads.controller.js';
import { Ad } from './entities/ad.entity.js';

@Module({
  imports: [
    ConfigModule,
    TypeOrmModule.forFeature([Ad]),
  ],
  controllers: [AdsController],
  providers: [AdsService],
})
export class AdsModule {}