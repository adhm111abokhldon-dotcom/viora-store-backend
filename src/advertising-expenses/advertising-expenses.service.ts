import {
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';

import { AdvertisingExpense } from './entities/advertising-expense.entity.js';
import { Ad } from '../ads/entities/ad.entity.js';
import { FinanceService } from '../finance/finance.service.js';

import { CreateAdvertisingExpenseDto } from './dto/create-advertising-expense.dto.js';
import { UpdateAdvertisingExpenseDto } from './dto/update-advertising-expense.dto.js';

interface AdExpenseFilter {
  adId?: number;
  from?: string;
  to?: string;
}

@Injectable()
export class AdvertisingExpensesService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly financeService: FinanceService,
  ) {}

  async create(dto: CreateAdvertisingExpenseDto) {
    const adRepository = this.dataSource.getRepository(Ad);
    const ad = await adRepository.findOneBy({ id: dto.adId });

    if (!ad) {
      throw new NotFoundException(`Ad with id ${dto.adId} not found`);
    }

    const expenseRepository = this.dataSource.getRepository(AdvertisingExpense);

    const expense = expenseRepository.create({
      adId: dto.adId,
      amount: this.financeService.fromCents(
        this.financeService.toCents(dto.amount),
      ),
      date: dto.date,
      platform: dto.platform,
      note: dto.note ?? null,
    });

    return expenseRepository.save(expense);
  }

  async findAll(filter: AdExpenseFilter = {}) {
    const expenseRepository = this.dataSource.getRepository(AdvertisingExpense);

    const queryBuilder = expenseRepository.createQueryBuilder('expense');

    if (filter.adId !== undefined) {
      queryBuilder.andWhere('expense.adId = :adId', {
        adId: filter.adId,
      });
    }

    if (filter.from) {
      queryBuilder.andWhere('expense.date >= :from', {
        from: filter.from,
      });
    }

    if (filter.to) {
      queryBuilder.andWhere('expense.date <= :to', {
        to: filter.to,
      });
    }

    queryBuilder.orderBy('expense.date', 'DESC');

    const [data, total] = await queryBuilder.getManyAndCount();

    return {
      data,
      meta: {
        total,
      },
    };
  }

  async findOne(id: number) {
    const expenseRepository = this.dataSource.getRepository(AdvertisingExpense);

    const expense = await expenseRepository.findOne({
      where: { id },
      relations: { ad: true },
    });

    if (!expense) {
      throw new NotFoundException(`Advertising expense with id ${id} not found`);
    }

    return expense;
  }

  async update(id: number, dto: UpdateAdvertisingExpenseDto) {
    const expenseRepository = this.dataSource.getRepository(AdvertisingExpense);

    const expense = await expenseRepository.findOneBy({ id });

    if (!expense) {
      throw new NotFoundException(`Advertising expense with id ${id} not found`);
    }

    if (dto.adId !== undefined) {
      const adRepository = this.dataSource.getRepository(Ad);
      const ad = await adRepository.findOneBy({ id: dto.adId });

      if (!ad) {
        throw new NotFoundException(`Ad with id ${dto.adId} not found`);
      }

      expense.adId = dto.adId;
    }

    if (dto.amount !== undefined) {
      expense.amount = this.financeService.fromCents(
        this.financeService.toCents(dto.amount),
      );
    }

    if (dto.date !== undefined) {
      expense.date = dto.date;
    }

    if (dto.platform !== undefined) {
      expense.platform = dto.platform;
    }

    if (dto.note !== undefined) {
      expense.note = dto.note;
    }

    return expenseRepository.save(expense);
  }

  async remove(id: number) {
    const expenseRepository = this.dataSource.getRepository(AdvertisingExpense);

    const expense = await expenseRepository.findOneBy({ id });

    if (!expense) {
      throw new NotFoundException(`Advertising expense with id ${id} not found`);
    }

    await expenseRepository.remove(expense);
    return { id };
  }

  async getSpendByAdAndDateRange(
    adId: number,
    from: string,
    to: string,
  ): Promise<{ totalCents: number; expenses: AdvertisingExpense[] }> {
    const expenseRepository = this.dataSource.getRepository(AdvertisingExpense);

    const expenses = await expenseRepository.find({
      where: {
        adId,
        date: (() => {
          const conditions: any = {};
          if (from) conditions.gte = from;
          if (to) conditions.lte = to;
          return conditions;
        })(),
      },
      order: { date: 'ASC' },
    });

    let totalCents = 0;
    for (const expense of expenses) {
      totalCents += this.financeService.toCents(expense.amount);
    }

    return { totalCents, expenses };
  }
}
