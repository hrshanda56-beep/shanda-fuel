import { ExactDecimal } from '../../platform/domain/primitives';

/** "s-ord22 081317" and "S-ORD22-081317" typed with spaces match. Mirrors the database column. */
export function sordKey(number: string): string {
  return number.replace(/ /g, '').toUpperCase();
}

export type SordBalance = {
  sordNumber: string;
  productId: string | null;
  fuelType: string;
  /** Litres not yet on an issued release note. */
  leftLitres: string;
};

type DrawLine = {
  sOrdNumber: string;
  productId?: string | null | undefined;
  quantity: string;
  unitLabel: string;
};

const EXACT = /^\d+(\.\d+)?$/;

/**
 * Why these lines cannot be drawn from the recorded S-ORDs, in plain words (empty when they can).
 * A number that was never recorded is not checked.
 */
export function sordProblems(
  lines: readonly DrawLine[],
  balances: readonly SordBalance[],
): string[] {
  const recorded = new Map(balances.map((item) => [sordKey(item.sordNumber), item]));
  const taken = new Map<string, ExactDecimal>();
  const problems: string[] = [];
  for (const line of lines) {
    const key = sordKey(line.sOrdNumber);
    const sord = recorded.get(key);
    if (!sord) continue;
    if (line.unitLabel.trim().toLowerCase() !== 'litres') {
      problems.push(`${sord.sordNumber} is counted in litres`);
      continue;
    }
    if (line.productId && sord.productId && line.productId !== sord.productId) {
      problems.push(`${sord.sordNumber} is for ${sord.fuelType}`);
      continue;
    }
    const quantity = line.quantity.trim();
    if (!EXACT.test(quantity)) continue;
    const sum = taken.get(key) ?? new ExactDecimal('0');
    taken.set(key, sum.add(new ExactDecimal(quantity)));
  }
  for (const [key, sum] of taken) {
    const sord = recorded.get(key)!;
    if (sum.value.gt(new ExactDecimal(sord.leftLitres).value)) {
      problems.push(
        `Only ${litresText(sord.leftLitres)} litres are left on ${sord.sordNumber}, and this note takes ${litresText(sum.value.toFixed(3))}`,
      );
    }
  }
  return [...new Set(problems)];
}

/** "140000.000" reads as "140,000", without passing through a float. */
export function litresText(value: string): string {
  const [whole = '0', fraction = ''] = value.split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const rest = fraction.replace(/0+$/, '');
  return rest ? `${grouped}.${rest}` : grouped;
}

/** Litres left at one depot of one fuel, across its S-ORDs. */
export type DepotFuel = { depotName: string; fuelType: string; leftLitres: string; sords: number };

/** Adds what is left on recorded S-ORDs by depot and fuel, exactly. Used-up ones are left out. */
export function depotFuel(
  sords: readonly {
    status: 'RECORDED' | 'CANCELLED';
    depotName: string;
    fuelType: string;
    leftLitres: string;
  }[],
): DepotFuel[] {
  const totals = new Map<string, { row: DepotFuel; sum: ExactDecimal }>();
  for (const sord of sords) {
    const left = new ExactDecimal(sord.leftLitres);
    if (sord.status !== 'RECORDED' || !left.value.gt(0)) continue;
    const key = `${sord.depotName.trim().toUpperCase()}\u0000${sord.fuelType}`;
    const entry = totals.get(key) ?? {
      row: { depotName: sord.depotName.trim(), fuelType: sord.fuelType, leftLitres: '0', sords: 0 },
      sum: new ExactDecimal('0'),
    };
    entry.sum = entry.sum.add(left);
    entry.row.sords += 1;
    totals.set(key, entry);
  }
  return [...totals.values()]
    .map(({ row, sum }) => ({ ...row, leftLitres: sum.value.toFixed(3) }))
    .sort((a, b) => a.depotName.localeCompare(b.depotName) || a.fuelType.localeCompare(b.fuelType));
}

export type MemoReplyState = 'WAITING' | 'PART' | 'REPLIED' | 'CANCELLED';

/** Where a memo stands with NOIC: no S-ORD yet, some lines still short, or fully answered. */
export function memoReplyState(
  memo: { id: string; status: 'SAVED' | 'CANCELLED'; lines: readonly { id: string }[] },
  sords: {
    sords: readonly { memoId: string; status: 'RECORDED' | 'CANCELLED' }[];
    waiting: readonly { memoLineId: string }[];
  },
): MemoReplyState {
  if (memo.status === 'CANCELLED') return 'CANCELLED';
  const replied = sords.sords.some((item) => item.memoId === memo.id && item.status === 'RECORDED');
  if (!replied) return 'WAITING';
  const lineIds = new Set(memo.lines.map((line) => line.id));
  return sords.waiting.some((item) => lineIds.has(item.memoLineId)) ? 'PART' : 'REPLIED';
}

/** The cubic metres a memo asks for, added exactly. */
export function requestedM3(lines: readonly { quantityM3: string }[]): string {
  return lines
    .reduce((sum, line) => sum.add(new ExactDecimal(line.quantityM3)), new ExactDecimal('0'))
    .value.toFixed(3);
}
