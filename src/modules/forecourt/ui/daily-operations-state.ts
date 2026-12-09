import type { StatusTone } from '../../../design-system/primitives';
import { mapA12OperatorError } from '../../costing/operator-errors';
import { STOCK_SHORTAGE_PATTERN } from '../stock-approval-message';
import { clientErrorMessage } from '../../../platform/errors/client';
import { sumDecimals } from '../../cash/ui/cash-visuals';

export type DailyOperationsState =
  'DRAFT' | 'RETURNED' | 'SUBMITTED' | 'PENDING_APPROVAL' | 'APPROVED' | 'LOCKED' | string;

const DECIMAL_TEXT = /^\d+(?:\.\d+)?$/;

/**
 * Litres sold as the closing reading is typed: closing minus opening, in exact decimals. Null
 * until both readings are numbers; negative when the closing is below the opening (the screen
 * says so). The saved figure comes from the server and replaces this after a save.
 */
export function liveLitresSold(opening: string, closing: string): string | null {
  const open = opening.trim();
  const close = closing.trim();
  if (!DECIMAL_TEXT.test(open) || !DECIMAL_TEXT.test(close)) return null;
  return sumDecimals([close, `-${open}`]);
}

/**
 * Sales value as the closing reading is typed: litres sold times the price per litre, in exact
 * decimals (no floating point). Null until both are plain numbers or when litres are negative; the
 * saved figure comes from the server and replaces this after a save.
 */
export function liveSalesValue(
  litres: string | null | undefined,
  unitPrice: string | null | undefined,
): string | null {
  const l = litres?.trim() ?? '';
  const p = unitPrice?.trim() ?? '';
  if (!DECIMAL_TEXT.test(l) || !DECIMAL_TEXT.test(p)) return null;
  const [li, lf = ''] = l.split('.');
  const [pi, pf = ''] = p.split('.');
  const scale = lf.length + pf.length;
  const digits = (BigInt(li + lf) * BigInt(pi + pf)).toString().padStart(scale + 1, '0');
  return scale === 0 ? digits : `${digits.slice(0, -scale)}.${digits.slice(-scale)}`;
}

export type LiveSalesFigures = Readonly<{
  expected: string;
  accounted: string;
  difference: string;
}>;

/**
 * The "This shift" sales totals as the person types. Expected sales start from the saved total and
 * move by however much each pump's live value differs from what was saved for it (so pumps with
 * more than one price period stay right); accounted for is the payments typed so far.
 */
export function liveSalesFigures(
  savedExpected: string,
  readings: ReadonlyArray<{
    openingReading: string;
    closingReading: string;
    unitPrice?: string | null;
    salesValue?: string | null;
  }>,
  payments: ReadonlyArray<{ amount: string }>,
): LiveSalesFigures {
  const moves = readings.flatMap((reading) => {
    const litres = liveLitresSold(reading.openingReading, reading.closingReading);
    if (litres === null || litres.startsWith('-')) return [];
    const value = liveSalesValue(litres, reading.unitPrice);
    if (value === null) return [];
    return [value, `-${reading.salesValue?.trim() || '0'}`];
  });
  const expected = sumDecimals([savedExpected, ...moves]);
  const accounted = sumDecimals(
    payments.map((item) => item.amount.trim()).filter((value) => DECIMAL_TEXT.test(value)),
  );
  return { expected, accounted, difference: sumDecimals([accounted, `-${expected}`]) };
}

export type LiveCashFigures = Readonly<{
  expected: string;
  paidOut: string;
  net: string;
  difference: string | null;
}>;

/**
 * The cash figures as the person types: cash taken on the Payments step, less cash paid out on the
 * Expenses step, against the cash counted. Rows without a number are left out; the difference waits
 * until the count is a number. The saved figures come from the server and replace these on Next.
 */
export function liveCashFigures(
  payments: ReadonlyArray<{ method: string; amount: string }>,
  expenses: ReadonlyArray<{ paymentMethod: string; amount: string }>,
  counted: string,
): LiveCashFigures {
  const amounts = (rows: ReadonlyArray<string>) =>
    rows.map((value) => value.trim()).filter((value) => DECIMAL_TEXT.test(value));
  const expected = sumDecimals(
    amounts(payments.filter((item) => item.method === 'CASH').map((item) => item.amount)),
  );
  const paidOut = sumDecimals(
    amounts(expenses.filter((item) => item.paymentMethod === 'CASH').map((item) => item.amount)),
  );
  const net = sumDecimals([expected, `-${paidOut}`]);
  const count = counted.trim();
  return {
    expected,
    paidOut,
    net,
    difference: DECIMAL_TEXT.test(count) ? sumDecimals([count, `-${net}`]) : null,
  };
}

/** What each step of the shift workspace is called, for the person entering it. */
const ENTRY_TITLES = [
  'Who is on shift?',
  'Pump readings',
  'How customers paid',
  'Expenses',
  'Count the cash',
  'Tank dips and deliveries',
  'Check and submit',
] as const;

/** The same steps as management sees them: a review of a submitted shift, never a form. */
const REVIEW_TITLES = [
  'Review: who worked this shift',
  'Review: pump readings',
  'Review: how customers paid',
  'Review: expenses',
  'Review: the cash count',
  'Review: tank dips and deliveries',
  'Approve or send back',
] as const;

export function stepTitle(step: number, reviewing: boolean): string {
  const titles = reviewing ? REVIEW_TITLES : ENTRY_TITLES;
  return titles[step] ?? titles[0];
}

export function isEditableDailyOperationsState(state: DailyOperationsState | undefined): boolean {
  return state === 'DRAFT' || state === 'RETURNED';
}

export function dailyOperationsStatusTone(state: DailyOperationsState): StatusTone {
  if (state === 'APPROVED' || state === 'LOCKED') return 'locked';
  if (state === 'RETURNED') return 'warning';
  if (state === 'SUBMITTED' || state === 'PENDING_APPROVAL') return 'pending';
  return 'informational';
}

export function dailyOperationsStatusLabel(state: DailyOperationsState): string {
  return state
    .toLowerCase()
    .replaceAll('_', ' ')
    .replace(/\b\w/g, (character) => character.toUpperCase());
}

/** Where a person can go to put a problem right: a step of this workspace, or another page. */
export type DailyOperationsFix =
  | Readonly<{ kind: 'link'; label: string; href: string }>
  | Readonly<{ kind: 'step'; label: string; step: number }>
  /** Closes the shift on this page, so the person need not go anywhere else. */
  | Readonly<{ kind: 'close-shift'; label: string }>
  /** Marks this shift as not operated, for a shift nobody worked. */
  | Readonly<{ kind: 'mark-not-operated'; label: string }>;

export type DailyOperationsProblem = Readonly<{ message: string; fix?: DailyOperationsFix }>;

const link = (label: string, href: string): DailyOperationsFix => ({ kind: 'link', label, href });
const step = (label: string, index: number): DailyOperationsFix => ({
  kind: 'step',
  label,
  step: index,
});

/**
 * What went wrong, in plain words, and where to go to put it right. A reason the server gave that
 * the person can act on is kept and matched before the generic wording for the HTTP status, so a
 * credit limit is never reported as "changed elsewhere". The step numbers are those of the
 * workspace: 0 team, 1 pumps, 2 payments, 3 expenses, 4 cash, 5 tank dips, 6 submit.
 */
export function dailyOperationsProblem(
  status: number,
  code: string | undefined,
  message: string | undefined,
  context?: Readonly<{
    attendantCount?: number;
    /** The shift's state, and whether the person may mark it not operated (the server only allows a shift that has not started). */
    shiftState?: string;
    canMarkNotOperated?: boolean;
    /** The server's error details, such as `{ reason: 'METER_NOT_SET_UP' }`. */
    details?: Record<string, unknown>;
    /** The station being closed, so the link opens that station's setup straight away. */
    stationId?: string;
    /** The company, so a link to another shift can be built. */
    tenantId?: string;
  }>,
): DailyOperationsProblem {
  // Matched by the server's reason when it was sent, and by the wording when only the message is
  // known, so every screen that shows this block offers the same way out.
  if (
    context?.details?.reason === 'METER_NOT_SET_UP' ||
    /not set up as working for this shift/i.test(message ?? '')
  ) {
    const detailStation = context?.details?.stationId;
    const stationId =
      context?.stationId ?? (typeof detailStation === 'string' ? detailStation : undefined);
    return {
      message: message ?? 'A pump is not set up for this shift.',
      fix: link(
        'Set the meter start date',
        stationId
          ? `/settings?tab=stations&setup=${encodeURIComponent(stationId)}&focus=meter-start`
          : '/settings?tab=stations',
      ),
    };
  }
  // Another shift is in the way: say which one, and open it so the person can deal with it.
  if (context?.details?.reason === 'SHIFT_OVERLAP') {
    const dayId = context.details.blockingBusinessDayId;
    const shiftId = context.details.blockingShiftId;
    return {
      message: message ?? 'Another shift at this station is in the way.',
      fix:
        context.tenantId &&
        context.stationId &&
        typeof dayId === 'string' &&
        typeof shiftId === 'string'
          ? link(
              context.details.blockingState === 'COMPLETED'
                ? 'Look at that shift'
                : 'Open that shift',
              `/operations/daily?${new URLSearchParams({ tenantId: context.tenantId, stationId: context.stationId, businessDayId: dayId, shiftId }).toString()}`,
            )
          : undefined,
    };
  }
  // A tank with too little stock on the day: the server already says what to do; the link opens
  // the form where opening stock is recorded.
  if (STOCK_SHORTAGE_PATTERN.test(message ?? '')) {
    return {
      message: message ?? '',
      fix: link('Record opening stock', '/go-live/opening-balances'),
    };
  }
  const a12Message = mapA12OperatorError(code, message);
  if (a12Message)
    return { message: a12Message, fix: link('Open inventory valuation', '/inventory/valuation') };
  const text = message ?? '';
  if (code === 'RECONCILIATION_ALREADY_EXISTS') {
    return {
      message:
        'A reconciliation already exists for this shift. Open the existing reconciliation instead.',
      fix: link('Open reconciliations', '/operations/reconciliations'),
    };
  }
  if (/operated shift must be completed|shift is not finished yet/i.test(text)) {
    return {
      message:
        'A shift is not finished yet. Close the meters and complete every shift in the list below, or mark a shift as not operated, then close the day.',
    };
  }
  // The server states why the shift cannot be closed, and what to do, in its own words.
  if (context?.details?.reason === 'OPENING_MISMATCH')
    return { message: text, fix: step('Fix the opening reading', 1) };
  if (/^This shift can(?:no|’)t be closed yet/i.test(text)) return { message: text };
  if (/sealed meter segments|meter-close boundary/i.test(text)) {
    if (
      context?.attendantCount === 0 &&
      context.shiftState === 'PLANNED' &&
      context.canMarkNotOperated === true
    ) {
      return {
        message:
          'No one worked this shift, so there are no pump readings to close. If the shift did not run, mark it as not operated. Nothing was changed.',
        fix: { kind: 'mark-not-operated', label: 'Mark as not operated' },
      };
    }
    if (context?.attendantCount === 0) {
      return {
        message:
          'This shift cannot be closed yet because no pump readings have been submitted for it. Enter the pump readings and submit them before it can be closed. Nothing was changed.',
        fix: step('Go to pump readings', 1),
      };
    }
    return {
      message:
        'This shift cannot be closed yet because no pump readings have been submitted for it. Open the shift figures, enter the pump readings and submit them, then press Close Shift again. Nothing was changed.',
      fix: step('Go to pump readings', 1),
    };
  }
  if (/meter-unavailable exception/i.test(text)) {
    return {
      message:
        'A pump meter was reported unavailable for this shift and the problem is still open. Resolve it first, then press Close Shift again.',
    };
  }
  if (/no matching sealed meter-segment evidence/i.test(text)) {
    return {
      message:
        'This shift has not been closed yet, so there is nothing to approve. Press Close Shift to close it, then approve again.',
      fix: { kind: 'close-shift', label: 'Close shift' },
    };
  }
  if (/sealed meter segment does not match/i.test(text)) {
    return {
      message:
        'The pump readings were changed after this shift was closed, so they no longer match the closed meters. Nothing was approved. Ask the owner or support to correct the closed meters.',
    };
  }
  if (/cannot approve it/i.test(text)) {
    return {
      message:
        'You submitted this reconciliation, so someone else must approve it. Ask another supervisor, finance or the owner.',
    };
  }
  if (/closing meter reading/i.test(text)) {
    return {
      message: 'Check the meter readings: closing cannot be below opening.',
      fix: step('Go to pump readings', 1),
    };
  }
  if (/variance explanations are required/i.test(text)) {
    return { message: text, fix: step('Go to the explanations', 6) };
  }
  if (/has no dip reading for this shift|have no dip reading for this shift/i.test(text)) {
    return { message: text, fix: step('Go to tank dips', 5) };
  }
  if (/select at least one attendant/i.test(text)) {
    return { message: text, fix: step('Choose the team', 0) };
  }
  if (/attendant is not assigned to this station/i.test(text)) {
    return {
      message:
        'One of the people chosen is not assigned to this station. Choose from the team list.',
      fix: step('Choose the team', 0),
    };
  }
  if (/who received the approved fuel|choose the customer for this credit sale/i.test(text)) {
    return { message: text, fix: step('Go to payments', 2) };
  }
  if (/credit limit|credit account|buy on account|prepaid money|cannot be charged/i.test(text)) {
    return { message: text, fix: link('Open customer accounts', '/customers') };
  }
  if (/selling price is not active/i.test(text)) {
    return {
      message:
        'The selling price for this product is not active. Set a current price, then try again.',
      fix: link('Set the selling price', '/operations/daily/price-change'),
    };
  }
  if (/pump-to-tank|unambiguous source tank/i.test(text)) {
    return {
      message:
        'This product has more than one tank, so the system cannot tell which tank the sale came from. Set up the tank for each pump, then approve again.',
      fix: link('Open tanks', '/inventory/tanks'),
    };
  }
  if (/meter-segment bridge/i.test(text)) {
    return {
      message:
        'This could not be approved on this system right now. Nothing was changed. Contact support.',
    };
  }
  if (status === 401) {
    return {
      message: 'Your session has expired. Sign in again to continue.',
      fix: link('Sign in again', '/login'),
    };
  }
  if (status === 403) return { message: 'You do not have permission for this station action.' };
  if (status === 404) {
    return {
      message: 'This station-day workspace is no longer available.',
      fix: link('Back to daily operations', '/operations'),
    };
  }
  // A shift opened before its time: the server's sentence already says when it can be opened.
  if (status === 409 && /can be opened from \d{1,2}:\d{2}/i.test(text)) {
    return { message: message!.trim() };
  }
  if (status === 409 || code === 'IDEMPOTENCY_CONFLICT') {
    return {
      message:
        'This workspace changed elsewhere or is already locked. Refresh before trying again.',
    };
  }
  if (code === 'DEPENDENCY_UNAVAILABLE') {
    return {
      message:
        'The server could not complete the audit safely. Try again when the connection is stable.',
    };
  }
  if (text.includes('price')) {
    return {
      message: 'The selling price is unavailable or no longer active.',
      fix: link('Set the selling price', '/operations/daily/price-change'),
    };
  }
  if (text.includes('payment')) {
    return { message: 'Check the payment evidence and try again.', fix: step('Go to payments', 2) };
  }
  return {
    message: clientErrorMessage({
      status,
      code,
      message,
      fallback: 'The station workspace could not complete that action. Try again.',
    }),
  };
}

/** The page that puts a problem right, for screens that only have the message text. */
export function dailyOperationsLinkFix(
  message: string | undefined,
  stationId?: string,
): Extract<DailyOperationsFix, { kind: 'link' }> | undefined {
  const fix = dailyOperationsProblem(0, undefined, message, { stationId }).fix;
  return fix?.kind === 'link' ? fix : undefined;
}

export function mapDailyOperationsError(
  status: number,
  code: string | undefined,
  message: string | undefined,
): string {
  return dailyOperationsProblem(status, code, message).message;
}

/** The part of the overview that says whether a closed day can be locked right now. */
export type LockCheckOverview = Readonly<{
  lockBlockedReason?: string | null;
  actions: Readonly<{ LockBusinessDay: Readonly<{ permissionGranted: boolean }> }>;
  selectedBusinessDay?: Readonly<{ id: string; state: string; version: number }>;
}>;

/**
 * The day to lock straight after an approval, or null. The day must be closed, nothing may block
 * the lock, and the person must be allowed to lock (only the owner and the administrator are).
 */
export function dayReadyToLock(
  overview: LockCheckOverview,
): { id: string; version: number } | null {
  const day = overview.selectedBusinessDay;
  if (!day || day.state !== 'CLOSED') return null;
  if (overview.lockBlockedReason) return null;
  if (!overview.actions.LockBusinessDay.permissionGranted) return null;
  return { id: day.id, version: day.version };
}

/**
 * Takes an approved report through post and lock, one command each. Each step is taken only if
 * the person may take it (`nextReportStep`); a refusal stops the chain and leaves the report where
 * it is, never undoing the approval. At most three steps are taken, so a report that does not move
 * cannot loop. Returns whether the report ended up locked. With `strict`, a failure is thrown so
 * the person who asked for this step is told why; otherwise it is swallowed.
 */
export async function settleReport(options: {
  readReport: () => Promise<ReportSettleInput | null>;
  send: (step: NonNullable<ReturnType<typeof nextReportStep>>) => Promise<void>;
  strict?: boolean;
}): Promise<boolean> {
  try {
    for (let step = 0; step < 3; step += 1) {
      const report = await options.readReport();
      if (!report) return false;
      if (report.revision?.state === 'LOCKED') return true;
      const next = nextReportStep(report);
      if (!next) return false;
      await options.send(next);
    }
    return false;
  } catch (cause) {
    if (options.strict) throw cause;
    return false;
  }
}

/** The part of a report that says what has to happen to it after it is approved. */
export type ReportSettleInput = Readonly<{
  revision?: Readonly<{ id: string; state: string; version: number }> | null;
  canPost?: boolean;
  canLockReport?: boolean;
}>;

/**
 * The next step an approved report needs, or null when there is none this person may take. An
 * approved report is posted, then locked; the business day can only be locked after both.
 */
export function nextReportStep(report: ReportSettleInput): {
  commandType: 'PostReconciliation' | 'LockReconciliation';
  revisionId: string;
  expectedVersion: number;
} | null {
  const revision = report.revision;
  if (!revision) return null;
  if (revision.state === 'APPROVED' && report.canPost) {
    return {
      commandType: 'PostReconciliation',
      revisionId: revision.id,
      expectedVersion: revision.version,
    };
  }
  if (revision.state === 'POSTED' && report.canLockReport) {
    return {
      commandType: 'LockReconciliation',
      revisionId: revision.id,
      expectedVersion: revision.version,
    };
  }
  return null;
}

export type ExplanationCategory = 'SALES' | 'CASH' | 'STOCK';
export type ExplanationStatus = 'NOT_NEEDED' | 'NEEDED' | 'EXPLAINED';

/**
 * Where one difference stands. This is the one place the question is answered: the checklist, the
 * hint under each box and the "explain" screen all read it, so they cannot disagree. A difference
 * that is written about is explained, whatever the figures say; one that needs a reason and has
 * none is NEEDED.
 */
export function explanationStatus(required: boolean, text: string | undefined): ExplanationStatus {
  if ((text ?? '').trim() !== '') return required ? 'EXPLAINED' : 'NOT_NEEDED';
  return required ? 'NEEDED' : 'NOT_NEEDED';
}

/** True when no difference is still waiting for its reason. */
export function allDifferencesExplained(
  required: Readonly<Record<ExplanationCategory, boolean>>,
  explanations: Readonly<Partial<Record<ExplanationCategory, string>>>,
): boolean {
  return (['SALES', 'CASH', 'STOCK'] as const).every(
    (category) => explanationStatus(required[category], explanations[category]) !== 'NEEDED',
  );
}

/** The line under an explanation box. */
export function explanationHint(status: ExplanationStatus): string {
  if (status === 'NEEDED') return 'Please explain this difference before submitting.';
  if (status === 'EXPLAINED') return 'Explained.';
  return 'Only needed if there is a difference.';
}
