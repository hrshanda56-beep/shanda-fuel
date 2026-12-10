import { describe, expect, it } from 'vitest';

import {
  chartBuckets,
  chartTable,
  dailyTotals,
  litresSeries,
  axisLabels,
  figureChars,
  plotValue,
  productTotals,
  signedLitres,
  signedMoney,
  varianceTone,
} from './dashboard-figures';

const row = (overrides: Partial<Parameters<typeof dailyTotals>[0][number]> = {}) => ({
  reportDate: '2026-10-11',
  stationId: 's1',
  litresSold: '578.125',
  salesValue: '1100.10',
  cashVariance: '-0.10',
  customerCreditEvidence: '20.00',
  prepaidEvidence: '5.05',
  reconciliationIds: ['r1'],
  ...overrides,
});

describe('dailyTotals', () => {
  it('is null without an approved report, never zero', () => {
    expect(dailyTotals([])).toBeNull();
  });

  it('ignores rows that only carry collections, deposits or dips', () => {
    const unapproved = row({ salesValue: '0', litresSold: '0', cashVariance: '0' });
    expect(dailyTotals([{ ...unapproved, reconciliationIds: [] }])).toBeNull();
    const totals = dailyTotals([
      row({ salesValue: '10', stationId: 's1' }),
      { ...row({ salesValue: '0', stationId: 's2' }), reconciliationIds: [] },
    ]);
    expect(totals).toMatchObject({ stationCount: 1, salesValue: '10' });
  });

  it('keeps an approved zero as zero and a shortage negative', () => {
    expect(dailyTotals([row({ cashVariance: '0.0000' })])?.cashVariance).toBe('0');
    expect(
      dailyTotals([
        row({ cashVariance: '-30.85' }),
        row({ stationId: 's2', cashVariance: '-0.15' }),
      ])?.cashVariance,
    ).toBe('-31');
  });

  it('sums stations with exact decimals', () => {
    const totals = dailyTotals([
      row(),
      row({ stationId: 's2', litresSold: '705.875', salesValue: '0.20', cashVariance: '0.30' }),
    ]);
    expect(totals).toMatchObject({
      stationCount: 2,
      litresSold: '1284',
      salesValue: '1100.3',
      cashVariance: '0.2',
      accountSales: '50.1',
    });
  });
});

describe('chartBuckets', () => {
  it('uses one bucket per day for 7D and 30D, ending today', () => {
    const week = chartBuckets('7D', '2026-10-11');
    expect(week.fromDate).toBe('2026-10-05');
    expect(week.buckets).toHaveLength(7);
    expect(week.buckets.at(-1)).toMatchObject({
      from: '2026-10-11',
      to: '2026-10-11',
      label: '11 Oct',
    });
    expect(chartBuckets('30D', '2026-10-11').buckets).toHaveLength(30);
  });

  it('groups 90D into 13 weeks and 12M into calendar months', () => {
    const quarter = chartBuckets('90D', '2026-10-11');
    expect(quarter.buckets).toHaveLength(13);
    expect(quarter.buckets.at(-1)?.to).toBe('2026-10-11');
    const year = chartBuckets('12M', '2026-10-11');
    expect(year.fromDate).toBe('2025-10-12');
    expect(year.buckets[0]).toMatchObject({ key: '2025-10', from: '2025-10-12', to: '2025-10-31' });
    expect(year.buckets.at(-1)).toMatchObject({
      key: '2026-10',
      from: '2026-10-01',
      to: '2026-10-11',
    });
    expect(year.buckets).toHaveLength(13);
  });
});

describe('litresSeries', () => {
  const buckets = chartBuckets('7D', '2026-10-11').buckets;
  const sales = [
    { businessDate: '2026-10-10', productName: 'Petrol', litres: '706' },
    { businessDate: '2026-10-10', productName: 'Diesel', litres: '578.5' },
    { businessDate: '2026-10-11', productName: 'Diesel', litres: '10' },
  ];

  it('leaves days without an approved report as gaps', () => {
    const series = litresSeries(sales, buckets);
    expect(series.slice(0, 5).every((point) => point.litres === null)).toBe(true);
    expect(series[5]).toMatchObject({
      litres: '1284.5',
      products: [
        { name: 'Diesel', litres: '578.5', unit: 'LITRES' },
        { name: 'Petrol', litres: '706', unit: 'LITRES' },
      ],
    });
  });

  it('lists Diesel first, then Petrol, then Gas, whatever their names sort to', () => {
    const rows = [
      { businessDate: '2026-10-10', productName: 'Gas', productKind: 'GAS', litres: '1' },
      { businessDate: '2026-10-10', productName: 'Petrol', productKind: 'PETROL', litres: '2' },
      { businessDate: '2026-10-10', productName: 'Zed Diesel', productKind: 'DIESEL', litres: '3' },
    ];
    expect(productTotals(rows).map((p) => p.name)).toEqual(['Zed Diesel', 'Petrol', 'Gas']);
    expect(litresSeries(rows, buckets)[5]?.products.map((p) => p.name)).toEqual([
      'Zed Diesel',
      'Petrol',
      'Gas',
    ]);
  });

  it('totals each product over the range', () => {
    expect(productTotals(sales)).toEqual([
      { name: 'Diesel', litres: '588.5', unit: 'LITRES' },
      { name: 'Petrol', litres: '706', unit: 'LITRES' },
    ]);
  });
});

describe('fuels measured in kilograms', () => {
  const rows = [
    { businessDate: '2026-10-11', productName: 'Diesel', litres: '100', unit: 'LITRES' as const },
    { businessDate: '2026-10-11', productName: 'LP Gas', litres: '40', unit: 'KILOGRAMS' as const },
  ];

  it('adds only the fuels in the chart unit, and lists each fuel in its own unit', () => {
    const point = litresSeries(rows, chartBuckets('7D', '2026-10-11').buckets).at(-1);
    expect(point?.unit).toBe('LITRES');
    expect(point?.litres).toBe('100');
    expect(point?.products).toEqual([
      { name: 'Diesel', litres: '100', unit: 'LITRES' },
      { name: 'LP Gas', litres: '40', unit: 'KILOGRAMS' },
    ]);
  });

  it('has no figure, not zero, for a day with only fuel in the other unit', () => {
    const buckets = chartBuckets('7D', '2026-10-11').buckets;
    const mixed = [
      { businessDate: '2026-10-10', productName: 'Diesel', litres: '100', unit: 'LITRES' as const },
      {
        businessDate: '2026-10-11',
        productName: 'LP Gas',
        litres: '40',
        unit: 'KILOGRAMS' as const,
      },
    ];
    const point = litresSeries(mixed, buckets).at(-1);
    expect(point?.unit).toBe('LITRES');
    expect(point?.litres).toBeNull();
  });

  it('draws the chart in kilograms when every fuel is sold in kilograms', () => {
    const gasOnly = rows.filter((row) => row.unit === 'KILOGRAMS');
    expect(litresSeries(gasOnly, chartBuckets('7D', '2026-10-11').buckets).at(-1)?.unit).toBe(
      'KILOGRAMS',
    );
  });

  it('says mixed units on a day total that adds litres and kilograms', () => {
    const base = {
      stationId: 's',
      salesValue: '1',
      cashVariance: '0',
      customerCreditEvidence: '0',
      prepaidEvidence: '0',
      reconciliationIds: ['r'],
    };
    expect(
      dailyTotals([{ ...base, reportDate: '2026-10-11', litresSold: '5', unit: 'MIXED' }])?.unit,
    ).toBe('MIXED');
  });
});

describe('small helpers', () => {
  it('keeps gaps as null and reads variance direction', () => {
    expect(plotValue(null)).toBeNull();
    expect(plotValue('12.5')).toBe(12.5);
    expect(varianceTone('0.00')).toBe('none');
    expect(varianceTone('-1')).toBe('short');
    expect(varianceTone('2')).toBe('over');
  });
});

describe('signed display', () => {
  it('puts the sign before the unit and leaves zero unsigned', () => {
    expect(signedMoney('-30.85')).toBe('($30.85)');
    expect(signedMoney('2')).toBe('+$2.00');
    expect(signedMoney('0.00')).toBe('$0.00');
    expect(signedLitres('-12.4')).toBe('(12 L)');
    expect(signedLitres('1284.5')).toBe('+1,285 L');
  });

  it('thins axis labels evenly', () => {
    const labels = Array.from({ length: 30 }, (_, i) => String(i));
    expect(axisLabels(labels)).toEqual(['0', '6', '12', '17', '23', '29']);
    expect(axisLabels(['a', 'b'])).toEqual(['a', 'b']);
    // The 7-day view shows every one of its seven days.
    expect(axisLabels(['1', '2', '3', '4', '5', '6', '7'], 7)).toEqual([
      '1',
      '2',
      '3',
      '4',
      '5',
      '6',
      '7',
    ]);
    expect(axisLabels(['1', '2', '3', '4', '5', '6', '7'])).toHaveLength(6);
  });
});

describe('configured products and unavailable stock variance', () => {
  it('keeps product names exactly as configured and never infers a category', () => {
    const rows = [
      { businessDate: '2026-10-11', productName: 'ULP 95 – Tank B', litres: '10' },
      { businessDate: '2026-10-11', productName: 'Blend E10', litres: '5' },
    ];
    expect(productTotals(rows).map((product) => product.name)).toEqual([
      'Blend E10',
      'ULP 95 – Tank B',
    ]);
    expect(litresSeries(rows, chartBuckets('7D', '2026-10-11').buckets).at(-1)?.products).toEqual([
      { name: 'Blend E10', litres: '5', unit: 'LITRES' },
      { name: 'ULP 95 – Tank B', litres: '10', unit: 'LITRES' },
    ]);
  });

  it('ignores sales outside the chart range', () => {
    const series = litresSeries(
      [{ businessDate: '2026-10-04', productName: 'Diesel', litres: '99' }],
      chartBuckets('7D', '2026-10-11').buckets,
    );
    expect(series.every((point) => point.litres === null)).toBe(true);
  });

  it('does not produce a stock variance figure at all', () => {
    expect(dailyTotals([row()])).not.toHaveProperty('inventoryVariance');
  });
});

describe('figureChars', () => {
  it('sizes figures by their longest word so numbers are never split', () => {
    expect(figureChars('$2,096.72')).toBe(9);
    expect(figureChars('($12,345.67)')).toBe(12);
    expect(figureChars('$120,000.00')).toBe(11);
    expect(figureChars('1,284L')).toBe(6);
    expect(figureChars('—')).toBe(6);
  });
});

describe('chartTable', () => {
  const sales = [
    { businessDate: '2026-10-10', productName: 'Petrol (sample)', litres: '706.000' },
    { businessDate: '2026-10-10', productName: 'Diesel (sample)', litres: '578.400' },
    { businessDate: '2026-10-11', productName: 'Diesel (sample)', litres: '10' },
  ];
  const table = chartTable(litresSeries(sales, chartBuckets('7D', '2026-10-11').buckets));

  it('has one row per period with its business dates, in order', () => {
    expect(table.rows).toHaveLength(7);
    expect(table.rows[0]).toMatchObject({ from: '2026-10-05', to: '2026-10-05' });
    expect(table.rows.at(-1)).toMatchObject({ from: '2026-10-11', to: '2026-10-11' });
  });

  it('keeps unapproved periods and missing products unavailable, never zero', () => {
    expect(table.products).toEqual(['Diesel (sample)', 'Petrol (sample)']);
    expect(table.rows[0]).toMatchObject({ total: null, byProduct: [null, null] });
    expect(table.rows[5]).toMatchObject({ total: '1284.4', byProduct: ['578.4', '706'] });
    expect(table.rows[6]).toMatchObject({ total: '10', byProduct: ['10', null] });
  });

  it('covers weeks and months with their full date span', () => {
    const weeks = chartTable(litresSeries([], chartBuckets('90D', '2026-10-11').buckets));
    expect(weeks.rows.at(-1)).toMatchObject({ from: '2026-10-05', to: '2026-10-11', total: null });
    const months = chartTable(litresSeries([], chartBuckets('12M', '2026-10-11').buckets));
    expect(months.rows[0]).toMatchObject({ from: '2025-10-12', to: '2025-10-31' });
  });
});
