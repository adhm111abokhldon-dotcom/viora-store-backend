import { BadRequestException } from '@nestjs/common';

export const REPORTING_TIME_ZONE = 'Asia/Beirut';

export type DateRangePreset =
  | 'today'
  | 'yesterday'
  | 'last-7-days'
  | 'last-30-days'
  | 'this-month'
  | 'last-month'
  | 'max'
  | 'custom';

export interface ResolvedDateRange {
  preset: DateRangePreset;
  label: string;
  fromDate: string | null;
  toDate: string | null;
  fromInclusive: Date | null;
  toExclusive: Date | null;
}

function parseDateOnly(value: string): string {
  const date = new Date(`${value}T00:00:00.000Z`);

  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    Number.isNaN(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value
  ) {
    throw new BadRequestException(
      'Dates must be valid ISO calendar dates (YYYY-MM-DD)',
    );
  }

  return value;
}

export function shiftDate(value: string, days: number): string {
  const date = new Date(`${parseDateOnly(value)}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

const calendar = new Intl.DateTimeFormat('en-US', {
  timeZone: REPORTING_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function formatDateInTimeZone(
  date: Date,
  timeZone = REPORTING_TIME_ZONE,
): string {
  const formatter =
    timeZone === REPORTING_TIME_ZONE
      ? calendar
      : new Intl.DateTimeFormat('en-US', {
          timeZone,
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        });
  const parts = formatter.formatToParts(date);
  const values = Object.fromEntries(
    parts.map(({ type, value }) => [type, value]),
  );

  return `${values.year}-${values.month}-${values.day}`;
}

export function firstInstantOfDate(value: string): Date {
  const target = parseDateOnly(value);
  const targetUtc = new Date(`${target}T00:00:00.000Z`).getTime();
  let low = targetUtc - 48 * 60 * 60 * 1000;
  let high = targetUtc + 48 * 60 * 60 * 1000;

  if (
    formatDateInTimeZone(new Date(low)) >= target ||
    formatDateInTimeZone(new Date(high)) < target
  ) {
    throw new BadRequestException(`Could not resolve business date: ${target}`);
  }

  while (high - low > 1) {
    const midpoint = Math.floor((low + high) / 2);
    if (formatDateInTimeZone(new Date(midpoint)) >= target) {
      high = midpoint;
    } else {
      low = midpoint;
    }
  }

  return new Date(high);
}

export function resolveDateRange(
  requestedRange?: string,
  from?: string,
  to?: string,
  now = new Date(),
): ResolvedDateRange {
  const range = requestedRange ?? (from || to ? 'custom' : 'last-7-days');
  const aliases: Record<string, DateRangePreset> = {
    all: 'max',
    'all-time': 'max',
    max: 'max',
    today: 'today',
    yesterday: 'yesterday',
    'last-7-days': 'last-7-days',
    'last-30-days': 'last-30-days',
    'this-month': 'this-month',
    'month-to-date': 'this-month',
    'custom-range': 'custom',
    thismonth: 'this-month',
    'last-month': 'last-month',
    lastmonth: 'last-month',
    custom: 'custom',
  };
  const key = range.trim().toLowerCase().replace(/\s+/g, '-');
  const preset = Object.hasOwn(aliases, key) ? aliases[key] : undefined;

  if (!preset) {
    throw new BadRequestException(`Unsupported report range: ${range}`);
  }
  if (preset === 'max' && (from || to)) {
    throw new BadRequestException('Maximum range cannot include custom dates');
  }

  const today = formatDateInTimeZone(now);
  const monthStart = `${today.slice(0, 7)}-01`;
  const previousMonthEnd = shiftDate(monthStart, -1);
  let fromDate: string | null;
  let toDate: string | null;
  let label: string;

  switch (preset) {
    case 'today':
      fromDate = today;
      toDate = today;
      label = 'Today';
      break;
    case 'yesterday':
      fromDate = shiftDate(today, -1);
      toDate = fromDate;
      label = 'Yesterday';
      break;
    case 'last-7-days':
      fromDate = shiftDate(today, -6);
      toDate = today;
      label = 'Last 7 days';
      break;
    case 'last-30-days':
      fromDate = shiftDate(today, -29);
      toDate = today;
      label = 'Last 30 days';
      break;
    case 'this-month':
      fromDate = monthStart;
      toDate = today;
      label = 'This month';
      break;
    case 'last-month':
      fromDate = `${previousMonthEnd.slice(0, 7)}-01`;
      toDate = previousMonthEnd;
      label = 'Last month';
      break;
    case 'custom':
      if (!from || !to) {
        throw new BadRequestException(
          'Custom date ranges require both from and to dates',
        );
      }
      fromDate = parseDateOnly(from);
      toDate = parseDateOnly(to);
      if (fromDate > toDate) {
        throw new BadRequestException(
          'The start date must not be after the end date',
        );
      }
      label = 'Custom range';
      break;
    case 'max':
      fromDate = null;
      toDate = null;
      label = 'Maximum available range';
      break;
  }

  return {
    preset,
    label,
    fromDate,
    toDate,
    fromInclusive: fromDate ? firstInstantOfDate(fromDate) : null,
    toExclusive: toDate ? firstInstantOfDate(shiftDate(toDate, 1)) : null,
  };
}
