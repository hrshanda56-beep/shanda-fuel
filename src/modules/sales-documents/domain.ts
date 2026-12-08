import { DECIMAL_POLICIES, ExactDecimal } from '../../platform/domain/primitives';
import { AppError } from '../../platform/errors';

/** Plain per-company rule, never a tax-authority claim (DEC-045). */
export type SalesDocumentType = 'QUOTATION' | 'INVOICE' | 'RECEIPT';

export type DraftLine = {
  readonly quantity: string;
  readonly unitPrice: string;
  /** A money amount taken off this line before tax. */
  readonly discountAmount: string;
  /** Percent, for example "15" for 15 percent. "0" means no tax. */
  readonly taxRate: string;
};

export type ComputedLine = {
  readonly netAmount: string;
  readonly taxAmount: string;
  readonly lineTotal: string;
};

export type DocumentTotals = {
  readonly lines: readonly ComputedLine[];
  readonly subtotal: string;
  readonly discountTotal: string;
  readonly taxTotal: string;
  readonly total: string;
};

const ZERO = new ExactDecimal('0');
/** The largest document total, after tax and discount. */
export const MAX_DOCUMENT_TOTAL = '999999999.99';
export const TOTAL_TOO_LARGE = 'This document total is too large. Check the quantities and prices.';
const HUNDREDTH = new ExactDecimal('0.01');
/** Documents are worked out in whole cents: every step is rounded half up to two decimals. */
const CENTS = { name: 'Cents', precision: 20, scale: 2 } as const;

function money(value: ExactDecimal): ExactDecimal {
  return value.quantize(CENTS, 'half-up');
}

/** Stored and printed with four decimals (the column scale), but only ever holding whole cents. */
function fixed(value: ExactDecimal): string {
  return money(value).value.toFixed(DECIMAL_POLICIES.money.scale);
}

/** Quantity times price for one line, rounded half up to cents. Exact. */
export function lineGross(quantity: string, unitPrice: string): string {
  return fixed(new ExactDecimal(quantity).multiply(new ExactDecimal(unitPrice)));
}

/**
 * Worked out in this order, each step rounded half up to cents: the line total (quantity times
 * price), the subtotal (the sum of the rounded lines), the discount, the tax on what is left after
 * the discount (one rounding per tax rate, shared back to the lines), then the total. Nothing goes
 * through JavaScript floating point, and the same function serves the screens, the PDF and the
 * server, so what is shown is what is stored.
 */
export function computeDocumentTotals(lines: readonly DraftLine[]): DocumentTotals {
  let subtotal = ZERO;
  let discountTotal = ZERO;
  const nets: ExactDecimal[] = [];
  const rates: ExactDecimal[] = [];
  for (const line of lines) {
    const gross = money(new ExactDecimal(line.quantity).multiply(new ExactDecimal(line.unitPrice)));
    const discount = money(new ExactDecimal(line.discountAmount));
    if (discount.value.gt(gross.value)) {
      throw new AppError(
        'VALIDATION_FAILED',
        'A line discount cannot be more than the line amount',
      );
    }
    const rate = new ExactDecimal(line.taxRate);
    if (rate.value.lt(0) || rate.value.gt(100)) {
      throw new AppError('VALIDATION_FAILED', 'A tax rate must be between 0 and 100');
    }
    subtotal = subtotal.add(gross);
    discountTotal = discountTotal.add(discount);
    nets.push(gross.subtract(discount));
    rates.push(rate);
  }
  // Tax is rounded once per rate on the combined amount, then shared back to the lines so the
  // lines add up to the document tax to the cent.
  const taxes: ExactDecimal[] = nets.map((net, i) =>
    money(net.multiply(rates[i]!).multiply(HUNDREDTH)),
  );
  const groups = new Map<string, number[]>();
  rates.forEach((rate, i) => {
    const key = rate.value.toFixed();
    groups.set(key, [...(groups.get(key) ?? []), i]);
  });
  let taxTotal = ZERO;
  for (const [key, indexes] of groups) {
    const base = indexes.reduce((sum, i) => sum.add(nets[i]!), ZERO);
    const groupTax = money(base.multiply(new ExactDecimal(key)).multiply(HUNDREDTH));
    const shared = indexes.reduce((sum, i) => sum.add(taxes[i]!), ZERO);
    const last = indexes[indexes.length - 1]!;
    taxes[last] = taxes[last]!.add(groupTax.subtract(shared));
    taxTotal = taxTotal.add(groupTax);
  }
  const computed: ComputedLine[] = nets.map((net, i) => ({
    netAmount: fixed(net),
    taxAmount: fixed(taxes[i]!),
    lineTotal: fixed(net.add(taxes[i]!)),
  }));
  const total = subtotal.subtract(discountTotal).add(taxTotal);
  if (total.value.gt(MAX_DOCUMENT_TOTAL)) {
    throw new AppError('VALIDATION_FAILED', TOTAL_TOO_LARGE);
  }
  return {
    lines: computed,
    subtotal: fixed(subtotal),
    discountTotal: fixed(discountTotal),
    taxTotal: fixed(taxTotal),
    total: fixed(total),
  };
}

/** Example: QT-2026-0007. The sequence restarts each calendar year, per company and type. */
export function formatDocumentNumber(prefix: string, year: number, sequence: number): string {
  if (!/^[A-Za-z0-9-]{1,10}$/.test(prefix)) throw new Error('Invalid document prefix');
  if (!Number.isInteger(year) || year < 2000 || year > 2200) throw new Error('Invalid year');
  if (!Number.isInteger(sequence) || sequence < 1) throw new Error('Invalid sequence');
  return `${prefix}-${year}-${String(sequence).padStart(4, '0')}`;
}

/** What is still owed, in whole cents: the invoice total less the receipts, each rounded to cents. */
export function invoiceBalance(invoiceTotal: string, receiptTotals: readonly string[]): string {
  const paid = receiptTotals.reduce((sum, value) => sum.add(money(new ExactDecimal(value))), ZERO);
  return fixed(money(new ExactDecimal(invoiceTotal)).subtract(paid));
}

export type PaymentState = 'UNPAID' | 'PART_PAID' | 'PAID' | 'OVERPAID';

export function paymentState(invoiceTotal: string, receiptTotals: readonly string[]): PaymentState {
  const balance = new ExactDecimal(invoiceBalance(invoiceTotal, receiptTotals));
  if (balance.value.eq(0)) return 'PAID';
  if (balance.value.lt(0)) return 'OVERPAID';
  const paid = receiptTotals.reduce((sum, value) => sum.add(money(new ExactDecimal(value))), ZERO);
  return paid.value.gt(0) ? 'PART_PAID' : 'UNPAID';
}
