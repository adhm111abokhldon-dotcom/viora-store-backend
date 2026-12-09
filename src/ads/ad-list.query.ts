import { BadRequestException } from '@nestjs/common';
import type { SelectQueryBuilder } from 'typeorm';

import { Ad } from './entities/ad.entity.js';
import { AdStatus } from './enums/ad-status.enum.js';

export interface AdListFilters {
  search?: string;
  status?: string;
  isActive?: boolean;
  campaignName?: string;
  adSetName?: string;
}

export interface AdListQuery extends AdListFilters {
  page: number;
  limit: number;
}

export function validateAdListFilters(filters: AdListFilters) {
  if (
    filters.status !== undefined &&
    !Object.values(AdStatus).some((status) => status === filters.status)
  ) {
    throw new BadRequestException('Invalid ad status');
  }
}

export function applyAdListFilters(
  builder: SelectQueryBuilder<Ad>,
  filters: AdListFilters,
) {
  let hasWhere = false;
  const addWhere = (
    condition: string,
    parameters: Record<string, string | boolean>,
  ) => {
    if (hasWhere) {
      builder.andWhere(condition, parameters);
    } else {
      builder.where(condition, parameters);
      hasWhere = true;
    }
  };

  const search = filters.search?.trim();
  if (search) {
    addWhere(
      '(ad.adName ILIKE :search OR ad.externalAdId ILIKE :search OR ad.campaignName ILIKE :search OR ad.adSetName ILIKE :search)',
      { search: `%${search}%` },
    );
  }
  if (filters.status !== undefined) {
    addWhere('ad.status = :status', { status: filters.status });
  }
  if (filters.isActive !== undefined) {
    addWhere('ad.isActive = :isActive', {
      isActive: filters.isActive,
    });
  }
  if (filters.campaignName?.trim()) {
    addWhere('ad.campaignName ILIKE :campaignName', {
      campaignName: `%${filters.campaignName.trim()}%`,
    });
  }
  if (filters.adSetName?.trim()) {
    addWhere('ad.adSetName ILIKE :adSetName', {
      adSetName: `%${filters.adSetName.trim()}%`,
    });
  }
}
