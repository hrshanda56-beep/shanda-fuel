import { describe, expect, it } from 'vitest';
import {
  RECORDING_FLOOR_DATE,
  earliestRecordableDay,
  startDateIsBeforeFloor,
} from '@/platform/domain/recording-floor';
import {
  isBackdated,
  isPriceDrop,
  isPriceJump,
  outcomeSentence,
  samePriceSameDay,
  startDayProblem,
} from './price-wizard';
import type { ConfigurationSetupOverview } from './contracts';

describe('price start day', () => {
  it('allows 01 Jan 2026 up to today, and nothing else', () => {
    expect(startDayProblem('', '2026-12-08')).toBeNull();
    expect(startDayProblem(RECORDING_FLOOR_DATE, '2026-12-08')).toBeNull();
    expect(startDayProblem('2026-12-08', '2026-12-08')).toBeNull();
    expect(startDayProblem('2025-12-31', '2026-12-08')).toMatch(/before 01 Jan 2026/);
    expect(startDayProblem('2026-12-09', '2026-12-08')).toMatch(/not happened yet/);
    expect(startDayProblem('2026-02-30', '2026-12-08')).toMatch(/real date/);
  });

  it('uses the later of the station start date and the floor', () => {
    expect(earliestRecordableDay('2024-05-01')).toBe('2026-01-01');
    expect(earliestRecordableDay('2026-03-10')).toBe('2026-03-10');
    expect(earliestRecordableDay(null)).toBe('2026-01-01');
    expect(startDateIsBeforeFloor('2025-12-31')).toBe(true);
    expect(startDateIsBeforeFloor('2026-01-01')).toBe(false);
  });

  it('asks again when a price is more than 10 times the current one', () => {
    expect(isPriceJump('16.50', '1.65')).toBe(false);
    expect(isPriceJump('16.51', '1.65')).toBe(true);
    expect(isPriceJump('165', null)).toBe(false);
  });

  it('asks again when a price is less than a tenth of the current one', () => {
    expect(isPriceDrop('0.165', '1.65')).toBe(false);
    expect(isPriceDrop('0.164', '1.65')).toBe(true);
    expect(isPriceDrop('0.001', '1.65')).toBe(true);
    expect(isPriceDrop('0.001', null)).toBe(false);
  });

  it('does not say "as soon as you save" for a backdated price', () => {
    const caps = { priceRequest: true, priceApprove: true, priceActivate: true } as never;
    expect(outcomeSentence(caps, 'DRAFT', true)).not.toMatch(/as soon as you save/);
    expect(isBackdated('2026-03-01', '2026-12-08')).toBe(true);
    expect(isBackdated('2026-12-08', '2026-12-08')).toBe(false);
  });

  it('catches the same price on the same day on the form', () => {
    const data = {
      stationTimezone: 'Africa/Harare',
      prices: [
        {
          id: 'a',
          productId: 'p',
          unitPrice: '1.650000',
          currency: 'USD',
          state: 'ACTIVE',
          effectiveFrom: '2026-03-01T00:00:00+02:00',
          version: 1,
        },
      ],
    } as unknown as ConfigurationSetupOverview;
    expect(samePriceSameDay(data, 'p', '1.65', '2026-03-01')).toMatch(
      /same price starting on 01 Mar 2026\./,
    );
    expect(samePriceSameDay(data, 'p', '1.65', '2026-03-02')).toBeNull();
    expect(samePriceSameDay(data, 'p', '1.70', '2026-03-01')).toBeNull();
  });
});
