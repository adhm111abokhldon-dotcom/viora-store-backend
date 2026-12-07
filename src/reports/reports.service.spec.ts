import { BadRequestException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { DataSource } from 'typeorm';

import { FinanceService } from '../finance/finance.service.js';
import { ReportsService } from './reports.service.js';

describe('ReportsService', () => {
  let service: ReportsService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ReportsService,
        FinanceService,
        { provide: DataSource, useValue: {} },
      ],
    }).compile();

    service = module.get<ReportsService>(ReportsService);
  });

  it('rejects unknown and empty custom ranges', () => {
    expect(() => service.getDatePresets('invalid')).toThrow(
      BadRequestException,
    );
    expect(() => service.getDatePresets('custom')).toThrow(
      BadRequestException,
    );
  });

  it('rejects invalid and reversed custom dates', () => {
    expect(() =>
      service.getDatePresets('custom', '2025-02-30', '2025-03-01'),
    ).toThrow(BadRequestException);
    expect(() =>
      service.getDatePresets('custom', '2025-03-02', '2025-03-01'),
    ).toThrow(BadRequestException);
  });
});
