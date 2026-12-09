import { describe, expect, it, vi } from 'vitest';
import {
  allDifferencesExplained,
  explanationHint,
  explanationStatus,
  dayReadyToLock,
  nextReportStep,
  settleReport,
  dailyOperationsStatusLabel,
  dailyOperationsStatusTone,
  isEditableDailyOperationsState,
  dailyOperationsProblem,
  dailyOperationsLinkFix,
  mapDailyOperationsError,
  liveLitresSold,
  liveCashFigures,
  liveSalesValue,
  liveSalesFigures,
  stepTitle,
} from './daily-operations-state';

describe('a shift in the way of starting a new one', () => {
  it('keeps the reason and links to the shift that is in the way', () => {
    const problem = dailyOperationsProblem(
      409,
      'CONFLICT',
      'The shift of 2026-11-20 is still open.',
      {
        tenantId: 't1',
        stationId: 's1',
        details: {
          reason: 'SHIFT_OVERLAP',
          blockingShiftId: 'sh1',
          blockingBusinessDayId: 'd1',
          blockingState: 'OPEN',
        },
      },
    );
    expect(problem.message).toBe('The shift of 2026-11-20 is still open.');
    expect(problem.fix).toEqual({
      kind: 'link',
      label: 'Open that shift',
      href: '/operations/daily?tenantId=t1&stationId=s1&businessDayId=d1&shiftId=sh1',
    });
  });

  it('shows the server sentence when a shift is opened before its time', () => {
    const sentence = 'This shift is scheduled for 18:00. It can be opened from 17:30.';
    expect(dailyOperationsProblem(409, 'CONFLICT', sentence).message).toBe(sentence);
  });

  it('still says "changed elsewhere" for an ordinary conflict', () => {
    expect(dailyOperationsProblem(409, 'CONFLICT', 'x').message).toMatch(/changed elsewhere/);
  });
});

describe('liveLitresSold', () => {
  it('is closing minus opening, exactly', () => {
    expect(liveLitresSold('65000', '100000')).toBe('35000.00');
    expect(liveLitresSold('100.125', '100.5')).toBe('0.375');
  });

  it('waits until both readings are numbers', () => {
    expect(liveLitresSold('65000', '')).toBeNull();
    expect(liveLitresSold('', '100')).toBeNull();
    expect(liveLitresSold('65000', '10x')).toBeNull();
  });

  it('goes negative when the closing is below the opening', () => {
    expect(liveLitresSold('500', '400')).toBe('-100.00');
  });
});

describe('liveCashFigures', () => {
  const payments = [
    { method: 'CASH', amount: '40000.00' },
    { method: 'CASH', amount: '5000' },
    { method: 'CARD', amount: '9000.00' },
    { method: 'CASH', amount: '' },
  ];
  const expenses = [
    { paymentMethod: 'CASH', amount: '1000.50' },
    { paymentMethod: 'BANK', amount: '700.00' },
  ];

  it('adds only cash payments, takes off only cash paid out, and compares to the count', () => {
    expect(liveCashFigures(payments, expenses, '50000')).toEqual({
      expected: '45000.00',
      paidOut: '1000.50',
      net: '43999.50',
      difference: '6000.50',
    });
  });

  it('waits for the count before showing a difference', () => {
    expect(liveCashFigures(payments, expenses, '').difference).toBeNull();
    expect(liveCashFigures(payments, expenses, 'abc').difference).toBeNull();
  });

  it('shows zeros when nothing has been entered', () => {
    expect(liveCashFigures([], [], '0')).toEqual({
      expected: '0.00',
      paidOut: '0.00',
      net: '0.00',
      difference: '0.00',
    });
  });

  it('is negative when less cash was counted than expected', () => {
    expect(liveCashFigures(payments, [], '44000').difference).toBe('-1000.00');
  });
});

describe('daily operations state mapping', () => {
  it('keeps returned revisions editable and approved revisions locked', () => {
    expect(isEditableDailyOperationsState('DRAFT')).toBe(true);
    expect(isEditableDailyOperationsState('RETURNED')).toBe(true);
    expect(isEditableDailyOperationsState('SUBMITTED')).toBe(false);
    expect(isEditableDailyOperationsState('APPROVED')).toBe(false);
  });

  it('communicates workflow state without relying on colour', () => {
    expect(dailyOperationsStatusTone('SUBMITTED')).toBe('pending');
    expect(dailyOperationsStatusTone('APPROVED')).toBe('locked');
    expect(dailyOperationsStatusLabel('PENDING_APPROVAL')).toBe('Pending Approval');
  });

  it('translates expected API failures into operational language', () => {
    expect(mapDailyOperationsError(409, 'CONFLICT', 'stale')).toContain('changed elsewhere');
    expect(mapDailyOperationsError(403, 'FORBIDDEN', 'no')).toContain('permission');
    expect(
      mapDailyOperationsError(
        400,
        'VALIDATION_FAILED',
        'Closing meter reading cannot be below opening',
      ),
    ).toContain('closing');
    expect(
      mapDailyOperationsError(
        409,
        'CONFLICT',
        'A canonical sale cannot be posted from an UNVALUED inventory stream',
      ),
    ).toContain('Inventory → Valuation');
  });
});

describe('daily operations problems', () => {
  const problem = dailyOperationsProblem;

  it('keeps the specific reason for a credit sale that cannot go ahead, and links to the customer', () => {
    const result = problem(
      409,
      'CONFLICT',
      'This would put Acme over their credit limit. Record a payment first, or ask a manager to approve a higher limit on the customer’s page.',
    );
    expect(result.message).toContain('credit limit');
    expect(result.message).not.toContain('changed elsewhere');
    expect(result.fix).toEqual({
      kind: 'link',
      label: 'Open customer accounts',
      href: '/customers',
    });
  });

  it('points an inactive selling price to the price change page', () => {
    const result = problem(409, 'CONFLICT', 'The selling price is not active for this product');
    expect(result.message).not.toContain('changed elsewhere');
    expect(result.fix).toEqual({
      kind: 'link',
      label: 'Set the selling price',
      href: '/operations/daily/price-change',
    });
  });

  it('takes the person to the step where the problem can be fixed', () => {
    expect(
      problem(400, 'VALIDATION_FAILED', 'Closing meter reading cannot be below opening reading')
        .fix,
    ).toEqual({ kind: 'step', label: 'Go to pump readings', step: 1 });
    expect(
      problem(400, 'VALIDATION_FAILED', 'Variance explanations are required for: cash, fuel').fix,
    ).toEqual({ kind: 'step', label: 'Go to the explanations', step: 6 });
    expect(
      problem(
        422,
        'VALIDATION_FAILED',
        'Tank T1 has no dip reading for this shift. Record a dip for it on the Tank dips step, then submit.',
      ).fix,
    ).toEqual({ kind: 'step', label: 'Go to tank dips', step: 5 });
    expect(
      problem(
        400,
        'VALIDATION_FAILED',
        'Select at least one attendant before submitting this reconciliation.',
      ).fix,
    ).toEqual({ kind: 'step', label: 'Choose the team', step: 0 });
    expect(
      problem(400, 'VALIDATION_FAILED', 'Choose the customer for this credit sale.').fix,
    ).toEqual({ kind: 'step', label: 'Go to payments', step: 2 });
  });

  it('says who has to act when the person who submitted tries to approve', () => {
    const result = problem(
      403,
      'FORBIDDEN',
      'The person who submitted a reconciliation cannot approve it',
    );
    expect(result.message).not.toContain('permission for this station action');
    expect(result.message).toContain('someone else');
  });

  it('does not show internal wording', () => {
    const bridge = problem(
      409,
      'DEPENDENCY_UNAVAILABLE',
      'The A12.1 reconciliation meter-segment bridge is not installed',
    );
    expect(bridge.message).not.toMatch(/A12|bridge|segment/i);
    const tanks = problem(
      409,
      'CONFLICT',
      'A reconciliation sale requires an explicit pump-to-tank mapping when a product has multiple active tanks',
    );
    expect(tanks.message).not.toMatch(/mapping/i);
    expect(tanks.fix).toEqual({ kind: 'link', label: 'Open tanks', href: '/inventory/tanks' });
  });

  it('offers sign-in again when the session has ended, and valuation when stock is unvalued', () => {
    expect(problem(401, 'UNAUTHENTICATED', undefined).fix).toEqual({
      kind: 'link',
      label: 'Sign in again',
      href: '/login',
    });
    expect(
      problem(
        409,
        'CONFLICT',
        'A canonical sale cannot be posted from an UNVALUED inventory stream',
      ).fix,
    ).toEqual({ kind: 'link', label: 'Open inventory valuation', href: '/inventory/valuation' });
  });

  it('explains an open shift in plain words instead of calling it a stale state', () => {
    const result = problem(
      409,
      'CONFLICT',
      'Every operated shift must be completed with authoritative sealed meter-close evidence, or explicitly marked NOT_OPERATED',
    );
    expect(result.message).toContain('Close the meters');
    expect(result.message).not.toMatch(/sealed|NOT_OPERATED|changed elsewhere/);
  });

  it('says in plain words what to do when no pump readings were submitted', () => {
    const result = problem(
      409,
      'CONFLICT',
      'Every operated shift requires sealed meter segments and an authoritative terminal meter-close boundary for each participating nozzle',
    );
    expect(result.message).toContain('Close Shift again');
    expect(result.message).toContain('submit');
    expect(result.message).not.toMatch(/segment|nozzle|boundary|changed elsewhere/i);
  });

  const NO_READINGS =
    'Every operated shift requires sealed meter segments and an authoritative terminal meter-close boundary for each participating nozzle';

  it('offers to mark a not-yet-started shift with no attendants as not operated when permitted', () => {
    const result = dailyOperationsProblem(409, 'CONFLICT', NO_READINGS, {
      attendantCount: 0,
      shiftState: 'PLANNED',
      canMarkNotOperated: true,
    });
    expect(result.fix).toEqual({ kind: 'mark-not-operated', label: 'Mark as not operated' });
    expect(result.message).not.toMatch(/segment|nozzle|boundary|changed elsewhere/i);
  });

  it('offers no not-operated button when the person is not permitted', () => {
    const result = dailyOperationsProblem(409, 'CONFLICT', NO_READINGS, {
      attendantCount: 0,
      shiftState: 'PLANNED',
      canMarkNotOperated: false,
    });
    expect(result.fix?.kind).not.toBe('mark-not-operated');
  });

  it('sends an open shift with no attendants to the pump readings, honestly', () => {
    const result = dailyOperationsProblem(409, 'CONFLICT', NO_READINGS, {
      attendantCount: 0,
      shiftState: 'OPEN',
      canMarkNotOperated: true,
    });
    expect(result.fix).toEqual({ kind: 'step', label: 'Go to pump readings', step: 1 });
    expect(result.message).toContain('submit');
    expect(result.message).not.toMatch(/not operated/i);
  });

  it('sends a shift that had attendants to its pump readings', () => {
    const result = dailyOperationsProblem(409, 'CONFLICT', NO_READINGS, { attendantCount: 2 });
    expect(result.fix).toEqual({ kind: 'step', label: 'Go to pump readings', step: 1 });
    expect(result.message).toContain('Close Shift again');
  });

  it('points to the pump readings when the attendant count is not known', () => {
    expect(problem(409, 'CONFLICT', NO_READINGS).fix).toEqual({
      kind: 'step',
      label: 'Go to pump readings',
      step: 1,
    });
  });

  it('keeps the reason the server gives for a shift that cannot be closed', () => {
    const reason =
      'This shift can’t be closed yet: the opening reading for pump 1 nozzle 1 should be 1000, not 900. Fix it, then close the shift again.';
    const result = problem(409, 'CONFLICT', reason);
    expect(result.message).toBe(reason);
    expect(result.message).not.toContain('changed elsewhere');
  });

  it('tells a manager to have the shift closed first when approval finds no closed meters', () => {
    const result = problem(
      409,
      'CONFLICT',
      'The reconciliation reading has no matching sealed meter-segment evidence',
    );
    expect(result.message).toContain('Close Shift');
    expect(result.message).not.toMatch(/segment|evidence|changed elsewhere/i);
  });

  it('says the readings changed after the shift was closed when approval finds a mismatch', () => {
    const result = problem(
      409,
      'CONFLICT',
      'The last sealed meter segment does not match the reconciliation closing reading',
    );
    expect(result.message).toContain('changed after this shift was closed');
    expect(result.message).not.toMatch(/segment|changed elsewhere/i);
  });

  it('adds no button when refreshing is the only remedy', () => {
    expect(problem(409, 'CONFLICT', 'stale').fix).toBeUndefined();
  });
});

describe('stepTitle: the review says what it is (C1)', () => {
  it('keeps the supervisor’s titles for the person entering the figures', () => {
    expect(stepTitle(0, false)).toBe('Who is on shift?');
    expect(stepTitle(6, false)).toBe('Check and submit');
  });

  it('gives management a review, not a form to fill in', () => {
    expect(stepTitle(0, true)).toBe('Review: who worked this shift');
    expect(stepTitle(1, true)).toBe('Review: pump readings');
    expect(stepTitle(5, true)).toBe('Review: tank dips and deliveries');
    expect(stepTitle(6, true)).toBe('Approve or send back');
    for (let step = 0; step < 7; step += 1) {
      expect(stepTitle(step, true)).not.toMatch(/submit|tick|add an/i);
    }
  });
});

describe('daily operations link fix from message text', () => {
  it('returns a page link only, never a step of the workspace', () => {
    expect(dailyOperationsLinkFix('The selling price is not active for this product')?.href).toBe(
      '/operations/daily/price-change',
    );
    expect(dailyOperationsLinkFix('Closing meter reading cannot be below opening')).toBeUndefined();
    expect(dailyOperationsLinkFix(undefined)).toBeUndefined();
  });
});

describe('liveSalesValue', () => {
  it('multiplies litres by price exactly', () => {
    expect(liveSalesValue('11000', '2.02')).toBe('22220.00');
    expect(liveSalesValue('0.375', '2.0200')).toBe('0.7575000');
    expect(liveSalesValue('0', '2.02')).toBe('0.00');
  });
  it('waits for numbers and rejects negative litres', () => {
    expect(liveSalesValue(null, '2.02')).toBeNull();
    expect(liveSalesValue('10', undefined)).toBeNull();
    expect(liveSalesValue('-5', '2.02')).toBeNull();
  });
});

describe('liveSalesFigures', () => {
  it('moves expected sales with the typed closings and sums typed payments', () => {
    const figures = liveSalesFigures(
      '0.00',
      [
        { openingReading: '79000', closingReading: '90000', unitPrice: '2.02', salesValue: '0' },
        { openingReading: '70000', closingReading: '70000', unitPrice: '2.02' },
      ],
      [{ amount: '100.00' }, { amount: '' }],
    );
    expect(figures).toEqual({ expected: '22220.00', accounted: '100.00', difference: '-22120.00' });
  });
});

describe('a pump that is not set up for the shift', () => {
  it('leads the person to the pump setup, whatever the wording', () => {
    const problem = dailyOperationsProblem(
      409,
      'CONFLICT',
      'This shift cannot be closed yet: the meter for pump A is not set up.',
      { details: { reason: 'METER_NOT_SET_UP' } },
    );
    expect(problem.fix).toEqual({
      kind: 'link',
      label: 'Set the meter start date',
      href: '/settings?tab=stations',
    });
  });

  it("opens that station's setup when the station is known, from the reason or the wording alone", () => {
    const fromReason = dailyOperationsProblem(409, 'CONFLICT', 'x', {
      details: { reason: 'METER_NOT_SET_UP', stationId: 'st 1' },
    });
    expect(fromReason.fix).toMatchObject({
      href: '/settings?tab=stations&setup=st%201&focus=meter-start',
    });
    const wording =
      'This shift cannot be closed yet: the meter for pump A nozzle 1 is not set up as working for this shift.';
    expect(dailyOperationsLinkFix(wording, 'st-1')?.href).toBe(
      '/settings?tab=stations&setup=st-1&focus=meter-start',
    );
    expect(dailyOperationsLinkFix('Something else went wrong', 'st-1')).toBeUndefined();
  });
});

describe('dayReadyToLock', () => {
  const ok = {
    lockBlockedReason: null,
    actions: { LockBusinessDay: { permissionGranted: true } },
    selectedBusinessDay: { id: 'd1', state: 'CLOSED', version: 7 },
  };
  it('returns the day when it is closed, unblocked and the person may lock', () => {
    expect(dayReadyToLock(ok)).toEqual({ id: 'd1', version: 7 });
  });
  it('returns null when the day is not closed, is blocked, or the person may not lock', () => {
    expect(
      dayReadyToLock({ ...ok, selectedBusinessDay: { id: 'd1', state: 'OPEN', version: 7 } }),
    ).toBeNull();
    expect(
      dayReadyToLock({ ...ok, selectedBusinessDay: { id: 'd1', state: 'LOCKED', version: 7 } }),
    ).toBeNull();
    expect(dayReadyToLock({ ...ok, selectedBusinessDay: undefined })).toBeNull();
    expect(dayReadyToLock({ ...ok, lockBlockedReason: 'A shift is still open.' })).toBeNull();
    expect(
      dayReadyToLock({ ...ok, actions: { LockBusinessDay: { permissionGranted: false } } }),
    ).toBeNull();
  });
});

describe('approval stopped by missing stock', () => {
  const noOpening =
    'This tank has no opening stock before this date. Record opening stock dated on or before 15 Jan 2026, then approve again.';

  it('keeps the plain sentence and links to the opening balance form', () => {
    const problem = dailyOperationsProblem(409, 'CONFLICT', noOpening);
    expect(problem.message).toBe(noOpening);
    expect(problem.fix).toEqual({
      kind: 'link',
      label: 'Record opening stock',
      href: '/go-live/opening-balances',
    });
  });

  it('does the same for the not-enough-stock sentence', () => {
    const text =
      'This tank does not hold enough stock for the fuel sold on 15 Jan 2026. Check the opening stock and the deliveries dated on or before 15 Jan 2026, then approve again.';
    const problem = dailyOperationsProblem(409, 'CONFLICT', text);
    expect(problem.message).toBe(text);
    expect(problem.fix?.kind).toBe('link');
  });
});

describe('difference explanations have one source of truth', () => {
  it('asks for a reason only when one is needed and missing', () => {
    expect(explanationStatus(true, '')).toBe('NEEDED');
    expect(explanationStatus(true, '   ')).toBe('NEEDED');
    expect(explanationStatus(true, 'Pump 2 was serviced')).toBe('EXPLAINED');
    expect(explanationStatus(false, '')).toBe('NOT_NEEDED');
  });

  it('checklist and hint agree: with an explanation both say done, without both say missing', () => {
    const need = { SALES: true, CASH: false, STOCK: false };
    const without = {};
    const withText = { SALES: 'Pump 2 was serviced' };
    expect(allDifferencesExplained(need, without)).toBe(false);
    expect(explanationHint(explanationStatus(need.SALES, undefined))).toMatch(/Please explain/);
    expect(allDifferencesExplained(need, withText)).toBe(true);
    expect(explanationHint(explanationStatus(need.SALES, withText.SALES))).toBe('Explained.');
  });

  it('is not satisfied while any one difference is still missing its reason', () => {
    const need = { SALES: true, CASH: true, STOCK: false };
    expect(allDifferencesExplained(need, { SALES: 'x' })).toBe(false);
    expect(allDifferencesExplained(need, { SALES: 'x', CASH: 'y' })).toBe(true);
  });
});

describe('nextReportStep', () => {
  const revision = (state: string) => ({ id: 'rev-1', state, version: 4 });

  it('posts an approved report first', () => {
    expect(
      nextReportStep({ revision: revision('APPROVED'), canPost: true, canLockReport: true }),
    ).toEqual({ commandType: 'PostReconciliation', revisionId: 'rev-1', expectedVersion: 4 });
  });

  it('locks a posted report next', () => {
    expect(
      nextReportStep({ revision: revision('POSTED'), canPost: true, canLockReport: true }),
    ).toEqual({ commandType: 'LockReconciliation', revisionId: 'rev-1', expectedVersion: 4 });
  });

  it('stops when the person may not take the step', () => {
    expect(nextReportStep({ revision: revision('APPROVED'), canPost: false })).toBeNull();
    expect(nextReportStep({ revision: revision('POSTED'), canLockReport: false })).toBeNull();
  });

  it('has nothing to do before approval or after locking', () => {
    expect(nextReportStep({ revision: revision('PENDING_APPROVAL'), canPost: true })).toBeNull();
    expect(
      nextReportStep({ revision: revision('LOCKED'), canPost: true, canLockReport: true }),
    ).toBeNull();
    expect(nextReportStep({ revision: null, canPost: true })).toBeNull();
  });
});

describe('settleReport', () => {
  type Step = 'APPROVED' | 'POSTED' | 'LOCKED';
  const report = (state: Step, version = 1, can = true) => ({
    revision: { id: 'rev-1', state, version },
    canPost: can,
    canLockReport: can,
  });

  /** A report that moves APPROVED -> POSTED -> LOCKED as commands are sent. */
  function movingReport(allowed: boolean = true) {
    let state: Step = 'APPROVED';
    let version = 4;
    const sent: string[] = [];
    return {
      sent,
      readReport: async () => report(state, version, allowed),
      send: async (step: { commandType: string; expectedVersion: number }) => {
        sent.push(`${step.commandType}@${step.expectedVersion}`);
        state = step.commandType === 'PostReconciliation' ? 'POSTED' : 'LOCKED';
        version += 1;
      },
    };
  }

  it('posts, then locks, with the version that was just read', async () => {
    const run = movingReport();
    expect(await settleReport(run)).toBe(true);
    expect(run.sent).toEqual(['PostReconciliation@4', 'LockReconciliation@5']);
  });

  it('does nothing and reports locked when the report is already locked', async () => {
    const send = vi.fn();
    expect(await settleReport({ readReport: async () => report('LOCKED'), send })).toBe(true);
    expect(send).not.toHaveBeenCalled();
  });

  it('stops without sending when this person may take no step', async () => {
    const send = vi.fn();
    expect(await settleReport({ readReport: async () => report('APPROVED', 1, false), send })).toBe(
      false,
    );
    expect(send).not.toHaveBeenCalled();
  });

  it('stops when the report cannot be read', async () => {
    const send = vi.fn();
    expect(await settleReport({ readReport: async () => null, send })).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });

  it('gives up after three steps when the report never moves', async () => {
    const send = vi.fn(async () => undefined);
    expect(await settleReport({ readReport: async () => report('APPROVED'), send })).toBe(false);
    expect(send).toHaveBeenCalledTimes(3);
  });

  it('swallows a refusal when not strict, leaving the report as it is', async () => {
    const send = vi.fn(async () => {
      throw new Error('A shift is not finished yet.');
    });
    expect(await settleReport({ readReport: async () => report('APPROVED'), send })).toBe(false);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('throws the refusal when strict, so the person is told why', async () => {
    const send = vi.fn(async () => {
      throw new Error('A shift is not finished yet.');
    });
    await expect(
      settleReport({ readReport: async () => report('APPROVED'), send, strict: true }),
    ).rejects.toThrow('A shift is not finished yet.');
  });

  it('stops after posting when the person may post but not lock', async () => {
    let state: Step = 'APPROVED';
    const sent: string[] = [];
    const result = await settleReport({
      readReport: async () => ({
        revision: { id: 'rev-1', state, version: 1 },
        canPost: true,
        canLockReport: false,
      }),
      send: async (step) => {
        sent.push(step.commandType);
        state = 'POSTED';
      },
    });
    expect(result).toBe(false);
    expect(sent).toEqual(['PostReconciliation']);
  });
});
