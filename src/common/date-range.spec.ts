import { BadRequestException } from '@nestjs/common';

import { formatDateInTimeZone, resolveDateRange } from './date-range.js';

describe('shared date ranges', () => {
  const now = new Date('2026-12-07T08:00:00.000Z');

  it.each([
    ['today', '2026-12-07', '2026-12-07'],
    ['yesterday', '2026-12-06', '2026-12-06'],
    ['last-7-days', '2026-12-01', '2026-12-07'],
    ['last-30-days', '2026-11-08', '2026-12-07'],
    ['month-to-date', '2026-12-01', '2026-12-07'],
    ['this-month', '2026-12-01', '2026-12-07'],
    ['last-month', '2026-11-01', '2026-11-30'],
  ])('resolves %s in Dubai time', (preset, fromDate, toDate) => {
    const range = resolveDateRange(preset, undefined, undefined, now);

    expect(range.fromDate).toBe(fromDate);
    expect(range.toDate).toBe(toDate);
    expect(formatDateInTimeZone(range.fromInclusive!)).toBe(fromDate);
    expect(
      formatDateInTimeZone(new Date(range.toExclusive!.getTime() - 1)),
    ).toBe(toDate);
  });

  it.each(['2026-01-31', '2026-07-31'])(
    'starts a new Dubai month at 20:00 UTC on %s',
    (date) => {
      const midnight = new Date(date + 'T20:00:00.000Z');
      const before = new Date(midnight.getTime() - 1);
      const month = resolveDateRange(
        'this-month',
        undefined,
        undefined,
        midnight,
      );
      expect(formatDateInTimeZone(before)).toBe(date);
      expect(month.fromInclusive).toEqual(midnight);
      expect(month.fromDate).toBe(month.toDate);
    },
  );

  it('uses inclusive custom dates with an exclusive next-day boundary', () => {
    const range = resolveDateRange('custom', '2026-03-29', '2026-03-29', now);

    expect(formatDateInTimeZone(range.fromInclusive!)).toBe('2026-03-29');
    expect(
      formatDateInTimeZone(new Date(range.toExclusive!.getTime() - 1)),
    ).toBe('2026-03-29');
    expect(range.toExclusive!.getTime() - range.fromInclusive!.getTime()).toBe(
      24 * 60 * 60 * 1000,
    );
  });

  it('rejects invalid and incomplete custom ranges', () => {
    expect(() => resolveDateRange('custom')).toThrow(BadRequestException);
    expect(() =>
      resolveDateRange('custom', '2026-02-30', '2026-03-01'),
    ).toThrow(BadRequestException);
    expect(() =>
      resolveDateRange('custom', '2026-03-02', '2026-03-01'),
    ).toThrow(BadRequestException);
  });

  it('normalizes maximum-range aliases', () => {
    expect(resolveDateRange('all', undefined, undefined, now).preset).toBe(
      'max',
    );
  });
});
