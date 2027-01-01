import { describe, expect, it } from 'vitest';

import './server';
import { translate } from './locale';

// The wording the bell and Today build from the waiting-work list. It is shortened on the
// server, so no screen scan sees it.
const messages = [
  'Reconciliation for 2 Dec 2026 needs approval',
  'A stock cost revaluation needs approval',
  'A new Diesel price of $1.65 needs approval',
  'An expense of $20.00 (Generator fuel) needs approval',
  'Order PO-0007 from Puma Energy needs approval',
  '1 supplier invoice not yet posted',
  '2 supplier invoices not yet posted',
  '1 supplier credit note not yet posted',
  '2 supplier credit notes not yet posted',
  'Supplier payment of $20.00 is waiting to be posted',
  '$20.00 of deposits awaiting bank confirmation',
  '$20.00 not yet banked',
  '1 provider settlement has a difference',
  '2 provider settlements have a difference',
  '1 provider settlement needs matching',
  '2 provider settlements need matching',
  '1 payment is not matched to a settlement',
  '2 payments are not matched to a settlement',
  '$20.00 overdue to 1 supplier',
  '$20.00 overdue to 2 suppliers',
  '$20.00 due to suppliers today',
  '$20.00 due to suppliers in 7 days',
  '1 supplier is owed more than the credit limit',
  '2 suppliers are owed more than the credit limit',
  '1 supplier is close to the credit limit',
  '2 suppliers are close to the credit limit',
  '1 customer is over their credit limit',
  '2 customers are over their credit limit',
  '1 customer is near their credit limit',
  '2 customers are near their credit limit',
  '1 customer is suspended',
  '2 customers are suspended',
];

// Names, products and order numbers are the company's own data and stay as typed.
const withoutData = (text: string) =>
  text.replace(/ARCTURUS|Puma Energy|Generator fuel|Diesel|PO-0007/g, '');

describe('notification wording in Chinese', () => {
  it('leaves no English in any waiting-work message', () => {
    const english = messages
      .flatMap((message) => [`${message} · ARCTURUS`, `ARCTURUS: ${message}`])
      .map((message) => translate('zh', message))
      .filter((chinese) => /[A-Za-z]{2}/.test(withoutData(chinese)));
    expect(english).toEqual([]);
  });
});

describe('form and error wording in Chinese', () => {
  it('keeps the values of a regular cost in their places', () => {
    expect(translate('zh', '$5.00 a month from 30 Dec 2026, with no end date')).toBe(
      '从 2026年12月30日 起每月 $5.00，无结束日期',
    );
    expect(translate('zh', '$5.00 a month from 1 Dec 2026 to 30 Dec 2026')).toBe(
      '从 2026年12月1日 起每月 $5.00，至 2026年12月30日',
    );
  });

  it('translates the kind in brackets and keeps the name', () => {
    expect(translate('zh', 'Harare office (Rent)')).toBe('Harare office（租金）');
    expect(translate('zh', 'Main depot (TEI1)')).toBe('Main depot (TEI1)');
  });

  it('translates messages that only show when something goes wrong or is chosen', () => {
    const english = [
      'That reference, number or code is already in use. Check it and try again.',
      'The supplier (the supplier)',
      'Opening cash balance',
      'Accounted by Pos',
      'Accounted by Ecocash',
    ].filter((message) => /[a-z]{3}/.test(translate('zh', message).replace('EcoCash', '')));
    expect(english).toEqual([]);
  });

  it('does not let the bracket and colon rules replace an existing translation', () => {
    for (const label of ['Amount paid in (Diesel)', 'Balance due (Diesel)', 'Before (Diesel)']) {
      expect(translate('zh', label)).not.toMatch(/Amount|Balance|Before|之前/);
    }
    expect(translate('zh', 'For example: Refunded to T. Moyo in cash on 12 Oct. · Diesel')).toBe(
      '例如：10 月 12 日现金退还给 T. Moyo。 · 柴油',
    );
  });
});
