import { Module } from '@nestjs/common';
import { FinanceService } from './finance.service.js';

@Module({
  providers: [FinanceService],
  exports: [FinanceService],
})
export class FinanceModule {}
