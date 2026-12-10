import { createElement } from 'react';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ColumnChart, type ColumnChartRow } from './column-chart';

const draw = (rows: ColumnChartRow[]) =>
  renderToStaticMarkup(createElement(ColumnChart, { unit: 'USD', rows, label: 'Due by month' }));

describe('column chart with nothing to draw', () => {
  it('says "No data yet" and draws no axis for no rows', () => {
    const html = draw([]);
    expect(html).toContain('No data yet');
    expect(html).not.toContain('recon-bars-axis');
  });

  it('does the same when every value is zero', () => {
    const html = draw([{ id: 'a', label: 'Dec', value: 0, display: '$0' }]);
    expect(html).toContain('No data yet');
    expect(html).not.toContain('recon-bars-axis');
  });

  it('still draws the chart when there is something to show', () => {
    const html = draw([{ id: 'a', label: 'Dec', value: 120, display: '$120' }]);
    expect(html).toContain('recon-bars-axis');
    expect(html).not.toContain('No data yet');
  });
});
