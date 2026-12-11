'use client';
import type { RecordData } from '../daily-operations-read-model';
import { shiftHeading } from '../shift-names';
import { DayShiftSwitcher } from './day-shift-switcher';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BEHIND_SCREEN_HEADER,
  OWN_CONFIRMATION_HEADER,
  OWN_ERRORS_HEADER,
  useConfirm,
  useToast,
} from '../../../design-system/feedback-provider';
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  Field,
  LoadingState,
  NumericInput,
  StatusBadge,
} from '../../../design-system/primitives';
import { MetricCard } from '../../../design-system/layout';
import {
  clearDraft as clearLocalDraft,
  draftStorageKey,
  loadDraft as loadLocalDraft,
  saveDraft as saveLocalDraft,
  type StoredDraft,
} from '../../../platform/drafts/local-draft';
import {
  OfflineError,
  classifyFailure,
  discardQueued,
  enqueueSave,
  listQueued,
  outboxStorageKey,
  syncQueued,
  type QueuedSave,
  type StepResult,
} from '../../../platform/drafts/outbox';
import { DocumentAttachments } from '../../documents/ui/document-attachments';
import { StepUpDialog } from '@/modules/setup/ui/step-up-dialog';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { InfoTip } from '../../../design-system/info-tip';
import { tankName } from './tank-name';
import { DailyTankDips, type TypedDip } from './daily-tank-dips';
import { PumpReadout } from './pump-readout';
import { dailyDayHref } from './daily-href';
import { OpeningReadingsEntry } from './opening-readings-entry';
import { WizardQuiet, useWizard } from '../../../design-system/wizard';
import { createSaveQueue } from '../../../design-system/save-queue';
import {
  EXPLAIN_QUESTION,
  buildScreens,
  checkCashCounted,
  checkClosing,
  checkMoney,
  keepUnsavedExpenses,
  savableExpenses,
  savablePayments,
  checkPaymentLine,
  paymentNeeds,
  indexOfScreen,
  neighbourScreen,
  resumeScreen,
  screenPosition,
  type Difference,
} from './figures-wizard';
import {
  AddMoreScreen,
  CashScreen,
  ExpenseAmountScreen,
  ExpensePaidScreen,
  ExpenseWhatScreen,
  ExplainScreen,
  NoPumpsScreen,
  PaymentLineScreen,
  PaymentNameScreen,
  PaymentWhoScreen,
  PumpScreen,
  SubmitScreen,
  type SubmitFigure,
  type SubmitReviewRow,
  TankScreen,
  TeamScreen,
} from './figures-screens';
import { TRANSITION_SUCCESS, submitSuccessMessage } from './transition-messages';
import { SubmittedNextSteps } from './submitted-next-steps';
import { sumDecimals } from '../../cash/ui/cash-visuals';
import {
  formatBusinessDate,
  formatDateTimeInTimeZone,
  formatDecimal,
  formatQuantity,
  quantityUnitShort,
  formatMoney,
  formatStatusLabel,
  formatTimeInTimeZone,
  moneyInputValue,
} from '../../../design-system/formatters';
import {
  allDifferencesExplained,
  dailyOperationsProblem,
  dailyOperationsStatusLabel,
  dailyOperationsStatusTone,
  dayReadyToLock,
  nextReportStep,
  settleReport,
  explanationHint,
  explanationStatus,
  isEditableDailyOperationsState,
  liveCashFigures,
  liveLitresSold,
  liveSalesValue,
  liveSalesFigures,
  stepTitle,
  type DailyOperationsFix,
  type LockCheckOverview,
} from './daily-operations-state';
import {
  createDraftSaveAttemptId,
  draftSaveCommandKey,
  type DraftSaveJournal,
} from './daily-operations-save';

export type DailyOperationsContext = Readonly<{
  tenantId: string;
  stationId: string;
  businessDayId: string;
  shiftId: string;
  reconciliationId?: string;
}>;

type AvailableReading = {
  nozzleId: string;
  pumpNumber: string;
  nozzleNumber: string;
  productId: string;
  productCode: string;
  productName: string;
  meterInstallationId: string | null;
  sellingPriceId: string | null;
  unitPrice: string | null;
  previousReading: string | null;
};

type OperationsContext = {
  viewerMembershipId?: string;
  station: { id: string; code: string; name: string; timezone: string };
  organisation: { id: string; name: string };
  businessDay: { id: string; date: string; state: string; version: number };
  reconciliationId?: string | null;
  shift: {
    id: string;
    state: string;
    businessDate: string;
    plannedStartAt: string;
    plannedEndAt: string;
    version: number;
    /** The shift's own name (for example Night shift), when it was opened from one. */
    name?: string | null;
  };
  attendants: Array<{ id: string; name: string }>;
  otherAttendants?: Array<{ id: string; name: string; stationName: string }>;
  availableReadings: AvailableReading[];
};

type Reading = {
  id?: string;
  nozzleId: string;
  productId: string;
  shiftId: string;
  openingReading: string;
  closingReading: string;
  sellingPriceId: string;
  unitPrice?: string;
  litresSold?: string;
  salesValue?: string;
  label?: string;
};

type Payment = {
  id?: string;
  method: PaymentMethod;
  amount: string;
  reference: string;
  note: string;
  /** Credit and prepaid sales name the customer; approved fuel names who received it. */
  customerAccountId: string;
  beneficiaryName: string;
};

const ACCOUNT_TYPE_FOR_METHOD: Partial<Record<PaymentMethod, 'CREDIT' | 'PREPAID_VALUE'>> = {
  CUSTOMER_CREDIT: 'CREDIT',
  PREPAID: 'PREPAID_VALUE',
};

type Expense = {
  id?: string;
  category: string;
  description: string;
  amount: string;
  paymentMethod: PaymentMethod;
  personPaid: string;
  reference: string;
};

type CommandResult = { version?: number; state?: string };
type PaymentMethod =
  | 'CASH'
  | 'POS'
  | 'ECOCASH'
  | 'BANK_TRANSFER'
  | 'CUSTOMER_CREDIT'
  | 'PREPAID'
  | 'STAFF_OR_MANAGEMENT_FUEL'
  | 'OTHER_APPROVED';

const paymentMethods: readonly PaymentMethod[] = [
  'CASH',
  'POS',
  'ECOCASH',
  'BANK_TRANSFER',
  'CUSTOMER_CREDIT',
  'PREPAID',
  'STAFF_OR_MANAGEMENT_FUEL',
  'OTHER_APPROVED',
];

const expensePaymentMethods: readonly PaymentMethod[] = ['CASH', 'ECOCASH', 'BANK_TRANSFER', 'POS'];

const methodLabels: Record<PaymentMethod, string> = {
  CASH: 'Cash',
  POS: 'Card (POS)',
  ECOCASH: 'EcoCash',
  BANK_TRANSFER: 'Bank transfer',
  CUSTOMER_CREDIT: 'Customer on credit',
  PREPAID: 'Prepaid account',
  STAFF_OR_MANAGEMENT_FUEL: 'Staff or management fuel',
  OTHER_APPROVED: 'Other (approved)',
};

/** The two ways customers usually pay, each asked on a screen of its own (#253). */
const NAMED_PAYMENTS: readonly PaymentMethod[] = ['CASH', 'POS'];
const NAMED_PAYMENT_TITLE: Partial<Record<PaymentMethod, string>> = {
  CASH: 'How much did customers pay in cash?',
  POS: 'How much was paid by card?',
};

/** The ways customers usually pay; one tap adds a line for each. */
const quickPayments: readonly PaymentMethod[] = ['CASH', 'ECOCASH', 'POS'];

const STEPS = ['Team', 'Pumps', 'Payments', 'Expenses', 'Cash', 'Tank dips', 'Submit'] as const;

/** The first letters of the first two words of a name, for the small round marker beside it. */
function initialsOf(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word.charAt(0).toUpperCase())
    .join('');
}

function newRowKey(): string {
  return crypto.randomUUID();
}

function paymentFromRecord(payment: RecordData['payments'][number]): Payment & { rowKey: string } {
  return {
    rowKey: payment.id || newRowKey(),
    id: payment.id,
    method: payment.method as PaymentMethod,
    amount: moneyInputValue(payment.amount),
    reference: payment.reference ?? '',
    note: payment.note ?? '',
    customerAccountId: payment.customerAccountId ?? '',
    beneficiaryName: payment.beneficiaryName ?? '',
  };
}

function expenseFromRecord(expense: RecordData['expenses'][number]): Expense & { rowKey: string } {
  return {
    rowKey: expense.id || newRowKey(),
    id: expense.id,
    category: expense.category,
    description: expense.description,
    amount: moneyInputValue(expense.amount),
    paymentMethod: expense.paymentMethod as PaymentMethod,
    personPaid: expense.personPaid ?? '',
    reference: expense.reference ?? '',
  };
}

/** Who was saved on the shift; before anything is saved, every attendant set up for the station. */
function startingAttendants(
  record: RecordData | null,
  operation: Pick<OperationsContext, 'attendants'>,
): string[] {
  if (record?.attendants.length) return record.attendants.map((row) => row.attendantId);
  if (record && !isEditableDailyOperationsState(record.state)) return [];
  return operation.attendants.map((attendant) => attendant.id);
}

/**
 * A closing reading equal to the opening means the pump sold nothing. A reading saved when the
 * shift opened starts exactly there, so only pumps that did sell need their closing changed.
 */
function readingFromRecord(reading: Reading & { id: string }): Reading & { rowKey: string } {
  // Keyed by the pump meter, as before the first save, so the screen showing (`pump:<key>`) is the
  // same one after a save finishes behind it. A sheet holds one reading per meter.
  return { ...reading, rowKey: reading.nozzleId };
}

function readingFromContext(
  reading: AvailableReading,
  shiftId: string,
): Reading & { rowKey: string } {
  return {
    rowKey: reading.nozzleId,
    nozzleId: reading.nozzleId,
    productId: reading.productId,
    shiftId,
    openingReading: reading.previousReading ?? '',
    closingReading: '',
    sellingPriceId: reading.sellingPriceId ?? '',
    unitPrice: reading.unitPrice ?? undefined,
    label: `Pump ${reading.pumpNumber} · nozzle ${reading.nozzleNumber} · ${reading.productName}`,
  };
}

type OperationsFailure = Error & { status?: number; code?: string; fix?: DailyOperationsFix };

/** The button that goes with a shown error, kept with its message so it never outlives it. */
type ErrorFix = { message: string; fix: DailyOperationsFix };

function errorFixFor(message: string, cause: unknown): ErrorFix | undefined {
  const fix = (cause as OperationsFailure | undefined)?.fix;
  return fix ? { message, fix } : undefined;
}

function errorFromResponse(status: number, body: unknown): OperationsFailure {
  const result = body as { error?: string; message?: string; details?: Record<string, unknown> };
  const problem = dailyOperationsProblem(status, result.error, result.message, {
    details: result.details,
  });
  const failure = new Error(problem.message) as OperationsFailure;
  failure.fix = problem.fix;
  failure.status = status;
  failure.code = result.error;
  Object.assign(failure, { details: result.details });
  return failure;
}

function isZero(value: string | null | undefined): boolean {
  return value === null || value === undefined || /^-?0(?:\.0+)?$/.test(value);
}

function SectionHeading({
  title,
  detail,
  headingId,
  asTip = false,
  action,
}: {
  /** A button shown at the right end of the heading row. */
  action?: React.ReactNode;
  title: string;
  detail?: string;
  headingId: string;
  /** The explanation sits behind a "?" for people reviewing; people entering see it written out. */
  asTip?: boolean;
}) {
  return (
    <>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '0.75rem',
          flexWrap: 'wrap',
        }}
      >
        <span className="heading-with-tip">
          <h2 id={headingId} className="profit-title">
            {title}
          </h2>
          {detail && asTip ? <InfoTip>{detail}</InfoTip> : null}
        </span>
        {action}
      </div>
      {detail && !asTip ? <p className="panel-detail">{detail}</p> : null}
    </>
  );
}

type LocalDraftData = {
  readings: Array<Reading & { rowKey: string }>;
  payments: Array<Payment & { rowKey: string }>;
  expenses: Array<Expense & { rowKey: string }>;
  attendantIds: string[];
  cashCounted: string;
  explanations: Record<string, string>;
};

export function DailyOperationsWorkspace({
  context,
  role = 'SUPERVISOR',
  initialData,
}: {
  context: DailyOperationsContext;
  initialData?: {
    operation: OperationsContext;
    record: RecordData | null;
    cash?: {
      availableAtStation: string;
      collectedButUnbanked: string;
      pendingBankConfirmation: string;
    };
    settlements: Array<{ providerName: string; state: string; unallocatedProviderAmount: string }>;
  };
  role?: 'SUPERVISOR' | 'MANAGEMENT';
}) {
  const confirm = useConfirm();
  const toast = useToast();
  const [activeReconciliationId, setActiveReconciliationId] = useState(context.reconciliationId);
  const [operation, setOperation] = useState<OperationsContext | null>(
    initialData?.operation ?? null,
  );
  const [record, setRecord] = useState<RecordData | null>(initialData?.record ?? null);
  const [readings, setReadings] = useState<Array<Reading & { rowKey: string }>>(
    initialData
      ? initialData.record?.readings.length
        ? initialData.record.readings.map(readingFromRecord)
        : initialData.operation.availableReadings.map((reading) =>
            readingFromContext(reading, context.shiftId),
          )
      : [],
  );
  const [payments, setPayments] = useState<Array<Payment & { rowKey: string }>>(
    initialData?.record?.payments.map(paymentFromRecord) ?? [],
  );
  const [expenses, setExpenses] = useState<Array<Expense & { rowKey: string }>>(
    initialData?.record?.expenses.map(expenseFromRecord) ?? [],
  );
  // Until the supervisor has saved who worked, everyone set up for the station starts ticked;
  // they untick whoever was absent. Nothing is recorded until the draft is saved.
  const [attendantIds, setAttendantIds] = useState<string[]>(() =>
    initialData ? startingAttendants(initialData.record, initialData.operation) : [],
  );
  const [cashCounted, setCashCounted] = useState(
    moneyInputValue(initialData?.record?.cash?.countedCash ?? ''),
  );
  const [approvalNote, setApprovalNote] = useState(initialData?.record?.approvalNote ?? '');
  const [explanations, setExplanations] = useState<Record<string, string>>(
    Object.fromEntries(
      initialData?.record?.explanations.map((row) => [row.category, row.explanation]) ?? [],
    ),
  );
  const [loading, setLoading] = useState(!initialData);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [errorFix, setErrorFix] = useState<ErrorFix>();
  const [conflict, setConflict] = useState(false);
  const [notice, setNotice] = useState<string>();
  // True right after figures are submitted: the next-steps screen shows instead of the review.
  const [justSubmitted, setJustSubmitted] = useState(false);
  const [correctingOpening, setCorrectingOpening] = useState(false);
  /** Pumps whose closing the person has typed into; the rest only show the opening as a hint. */
  const [closingTouched, setClosingTouched] = useState<Set<string>>(() => new Set());
  const [correctionReason, setCorrectionReason] = useState('');
  const [dirty, setDirty] = useState(
    () =>
      Boolean(initialData) &&
      !initialData?.record?.attendants.length &&
      startingAttendants(initialData?.record ?? null, initialData!.operation).length > 0,
  );
  const [step, setStep] = useState(0);
  // Set once the person has been asked about going on with nobody ticked; ticking anyone resets it.
  const [noOneAsked, setNoOneAsked] = useState(false);
  // The supervisor entering a shift's figures goes through them one question per screen (#253);
  // `wizard.step` is the id of the screen showing. Everyone else keeps the stepped overview.
  const wizard = useWizard<string>({ start: 'team', sequence: [], onCancel: () => undefined });
  const wizardResumed = useRef(false);
  const router = useRouter();
  // A refresh keeps the person on the step they were on: it is kept in the address, not just in memory.
  const stepRestored = useRef(false);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const saved = Number(new URL(window.location.href).searchParams.get('step'));
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read once after load; the server cannot know the address
    if (Number.isInteger(saved) && saved > 0 && saved < STEPS.length) setStep(saved);
  }, []);
  useEffect(() => {
    // The first run is the initial render, before the saved step has been applied.
    if (!stepRestored.current) {
      stepRestored.current = true;
      return;
    }
    const url = new URL(window.location.href);
    if (step > 0) url.searchParams.set('step', String(step));
    else url.searchParams.delete('step');
    if (url.href !== window.location.href)
      window.history.replaceState(window.history.state, '', url);
  }, [step]);
  const [returnReason, setReturnReason] = useState('');
  const [returning, setReturning] = useState(false);
  const [settleStepUp, setSettleStepUp] = useState(false);
  const [stepUpRetry, setStepUpRetry] = useState<{
    values: Record<string, unknown>;
    savedVersion?: number;
  } | null>(null);
  const saveJournal = useRef<DraftSaveJournal | undefined>(undefined);
  // Continue moves on at once; the figures are saved behind the screen, one save at a time.
  const [savingBehind, setSavingBehind] = useState(false);
  const [saveQueue] = useState(() => createSaveQueue((pending) => setSavingBehind(pending > 0)));
  /** The newest copy of the sheet, as soon as it is read (state follows a render later). */
  const recordRef = useRef<RecordData | null>(initialData?.record ?? null);
  /** The newest version of the sheet this page knows of, from a save or a reload. */
  const versionRef = useRef<number | null>(null);
  /** What each part of the sheet last held when saved, so an unchanged part is not sent again. */
  const lastSent = useRef(new Map<string, string>());
  /** Counts edits, so a save finishing behind the screen never overwrites what was typed since. */
  const editCount = useRef(0);
  /** The newest `saveDraft`, so a queued save sends the figures as they are when it runs. */
  const latestSave = useRef<(announce?: boolean, behindFrom?: string) => Promise<number | null>>(
    async () => null,
  );

  const contextQuery = useMemo(
    () =>
      new URLSearchParams({
        tenantId: context.tenantId,
        stationId: context.stationId,
        businessDayId: context.businessDayId,
        shiftId: context.shiftId,
      }),
    [context.businessDayId, context.shiftId, context.stationId, context.tenantId],
  );

  const syncDraft = useCallback(
    (next: RecordData | null, nextOperation: OperationsContext) => {
      if (!next) {
        setReadings(
          nextOperation.availableReadings.map((reading) =>
            readingFromContext(reading, context.shiftId),
          ),
        );
        setPayments([]);
        setExpenses([]);
        const everyone = startingAttendants(null, nextOperation);
        setAttendantIds(everyone);
        setDirty(everyone.length > 0);
        setCashCounted('');
        setApprovalNote('');
        setExplanations({});
        return;
      }
      const nextReadings = next.readings.length
        ? next.readings.map(readingFromRecord)
        : nextOperation.availableReadings.map((reading) =>
            readingFromContext(reading, context.shiftId),
          );
      setReadings(nextReadings);
      setPayments((previous) =>
        keepUnsavedExpenses(next.payments.map(paymentFromRecord), previous),
      );
      setExpenses((previous) =>
        keepUnsavedExpenses(next.expenses.map(expenseFromRecord), previous),
      );
      const saved = startingAttendants(next, nextOperation);
      setAttendantIds(saved);
      setCashCounted(moneyInputValue(next.cash?.countedCash ?? ''));
      setApprovalNote(next.approvalNote ?? '');
      setExplanations(
        Object.fromEntries(next.explanations.map((item) => [item.category, item.explanation])),
      );
      setDirty(!next.attendants.length && saved.length > 0);
    },
    [context.shiftId],
  );

  const load = useCallback(
    async (options?: {
      quiet?: boolean;
      /**
       * Asked once the figures arrive: false keeps what is typed on screen and only refreshes the
       * sheet's totals and version (a save behind the screen finished after more was typed).
       */
      replaceTyped?: () => boolean;
      /** Read behind the screen after a save: no busy cursor. */
      behind?: boolean;
    }) => {
      // A quiet reload refreshes the figures in place, so the step and the scroll position stay put.
      if (!options?.quiet) setLoading(true);
      setError(undefined);
      setConflict(false);
      const replaceTyped = options?.replaceTyped ?? (() => true);
      const headers: Record<string, string> = options?.behind
        ? { [BEHIND_SCREEN_HEADER]: '1' }
        : {};
      try {
        // The day and the sheet are fetched side by side: neither needs the other's answer.
        const [operationResponse, recordResponse] = await Promise.all([
          fetch(`/api/forecourt/operations/daily?${contextQuery.toString()}`, {
            cache: 'no-store',
            headers,
          }),
          activeReconciliationId
            ? fetch(
                `/api/forecourt/reconciliations/${activeReconciliationId}?tenantId=${encodeURIComponent(context.tenantId)}&stationId=${encodeURIComponent(context.stationId)}`,
                { cache: 'no-store', headers },
              )
            : Promise.resolve(null),
        ]);
        const operationBody = await operationResponse.json();
        if (!operationResponse.ok) throw errorFromResponse(operationResponse.status, operationBody);
        const nextOperation = operationBody as OperationsContext;
        setOperation(nextOperation);

        if (!recordResponse || recordResponse.status === 404) {
          versionRef.current = null;
          recordRef.current = null;
          setRecord(null);
          if (replaceTyped()) syncDraft(null, nextOperation);
          return;
        }
        const recordBody = await recordResponse.json();
        if (!recordResponse.ok) throw errorFromResponse(recordResponse.status, recordBody);
        const nextRecord = recordBody as RecordData;
        versionRef.current = Math.max(versionRef.current ?? 0, nextRecord.version);
        // Set now, not after the next render: a save queued right behind this reload reads it.
        recordRef.current = nextRecord;
        setRecord(nextRecord);
        if (replaceTyped()) syncDraft(nextRecord, nextOperation);
      } catch (cause) {
        const message =
          cause instanceof Error ? cause.message : 'The operations workspace could not be loaded.';
        setError(message);
        setErrorFix(errorFixFor(message, cause));
      } finally {
        setLoading(false);
      }
    },
    [activeReconciliationId, context.stationId, context.tenantId, contextQuery, syncDraft],
  );
  const reloadQuietly = useCallback(() => load({ quiet: true }), [load]);
  const currentVersion = useCallback(() => versionRef.current ?? 0, []);
  const latestRecord = useCallback(() => recordRef.current, []);
  /** After a dip saved behind the screen: refresh the sheet without a busy cursor. */
  const reloadBehind = useCallback(() => load({ quiet: true, behind: true }), [load]);
  // Another sheet starts with nothing known about what was saved.
  useEffect(() => {
    versionRef.current = null;
    lastSent.current.clear();
  }, [activeReconciliationId]);
  // Any change to the answers counts as an edit (a reload that fills them in counts too, harmlessly).
  useEffect(() => {
    editCount.current += 1;
  }, [readings, payments, expenses, attendantIds, cashCounted, explanations, correctionReason]);

  useEffect(() => {
    if (initialData && activeReconciliationId === context.reconciliationId) return;
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load, initialData, activeReconciliationId, context.reconciliationId]);

  useEffect(() => {
    if (!dirty) return;
    const warnBeforeLeaving = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warnBeforeLeaving);
    return () => window.removeEventListener('beforeunload', warnBeforeLeaving);
  }, [dirty]);

  async function sendCommand(
    commandType: string,
    values: Record<string, unknown>,
    idempotencyKey = `ui-${commandType}-${activeReconciliationId ?? 'new'}-${crypto.randomUUID()}`,
    /** Sent behind the screen while the person carries on: no busy cursor. */
    behind = false,
  ): Promise<CommandResult> {
    let response: Response;
    try {
      response = await fetch('/api/forecourt/commands', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': idempotencyKey,
          [OWN_ERRORS_HEADER]: '1',
          ...(behind ? { [BEHIND_SCREEN_HEADER]: '1' } : {}),
          // The supervisor's figures save at every question; the page says "Saved" once, not each time.
          ...((role === 'SUPERVISOR' || isEditableDailyOperationsState(record?.state)) &&
          /^(Save|Set)/.test(commandType)
            ? { [OWN_CONFIRMATION_HEADER]: '1' }
            : {}),
        },
        body: JSON.stringify({ commandType, ...values }),
      });
    } catch {
      throw new OfflineError();
    }
    const body = await response.json();
    if (!response.ok) throw errorFromResponse(response.status, body);
    return body as CommandResult;
  }

  async function createDraft() {
    setBusy(true);
    setError(undefined);
    const reconciliationId = activeReconciliationId ?? crypto.randomUUID();
    try {
      await sendCommand('CreateProductionReconciliation', {
        tenantId: context.tenantId,
        stationId: context.stationId,
        reconciliationId,
        businessDayId: context.businessDayId,
        shiftId: context.shiftId,
        expectedVersion: 0,
      });
      setActiveReconciliationId(reconciliationId);
      const url = new URL(window.location.href);
      url.searchParams.set('reconciliationId', reconciliationId);
      window.history.replaceState({}, '', url);
      await load();
    } catch (cause) {
      const failure = cause as OperationsFailure & {
        details?: { existingReconciliationId?: unknown };
      };
      const existingId = failure.details?.existingReconciliationId;
      if (failure.code === 'RECONCILIATION_ALREADY_EXISTS' && typeof existingId === 'string') {
        setActiveReconciliationId(existingId);
        const url = new URL(window.location.href);
        url.searchParams.set('reconciliationId', existingId);
        window.location.assign(url.toString());
        return;
      }
      const message = cause instanceof Error ? cause.message : 'The draft could not be created.';
      setError(message);
      setErrorFix(errorFixFor(message, cause));
    } finally {
      setBusy(false);
    }
  }

  // Arriving at a running shift with no figures yet goes straight to entering them: the person
  // never has to press a "begin" button. A failed attempt shows its error and leaves the button.
  const autoStarted = useRef(false);
  useEffect(() => {
    if (autoStarted.current || loading || record || !operation || error) return;
    if (operation.shift.state !== 'OPEN' || typeof window === 'undefined') return;
    const timer = window.setTimeout(() => {
      autoStarted.current = true;
      void createDraft();
    }, 0);
    return () => window.clearTimeout(timer);
  });

  /**
   * Saves the draft; resolves to the new revision version, or null when nothing was saved.
   *
   * `behindFrom` is set when the save runs behind the screen after Continue (the id of the screen
   * that was left). It then shows no spinner and no "Saved" line, keeps whatever was typed since,
   * and on a failure brings the person back to that screen with the problem. Called without it, it
   * first waits for any save still running behind the screen, so saves never overlap.
   */
  async function saveDraft(announce = false, behindFrom?: string): Promise<number | null> {
    const behind = behindFrom !== undefined;
    if (!behind && saveQueue.pending > 0) {
      // Even if that save failed, this one is a fresh try: it may be the person retrying.
      setBusy(true);
      await saveQueue.flush();
      setBusy(false);
    }
    savedForLater.current = false;
    if (!record || !operation) return null;
    // Nothing typed since the last save: the save behind the screen has already stored it all.
    if (!dirty && !saveJournal.current) return Math.max(versionRef.current ?? 0, record.version);
    const editsAtStart = editCount.current;
    if (correctingOpening && correctionReason.trim().length < 5) {
      setError(
        'Say why the opening reading is being corrected (at least 5 characters). Nothing was saved.',
      );
      return null;
    }
    if (readings.some((reading) => !reading.sellingPriceId)) {
      const message =
        'Every pump needs a selling price that was in force on this day before saving. If this day is before the first price was recorded, ask the owner.';
      setError(message);
      setErrorFix({
        message,
        fix: {
          kind: 'link',
          label: 'Set the selling price',
          href: '/operations/daily/price-change',
        },
      });
      return null;
    }
    if (!behind) {
      setBusy(true);
      setNotice(undefined);
    }
    setError(undefined);
    try {
      const common = {
        tenantId: context.tenantId,
        stationId: context.stationId,
        reconciliationId: activeReconciliationId,
      };
      if (dirty || !saveJournal.current) {
        const parts: DraftSaveJournal['commands'] = [
          { commandType: 'SetAttendants', values: { attendantIds } },
          {
            commandType: 'SaveMeterReadings',
            values: {
              ...(correctingOpening ? { openingCorrectionReason: correctionReason.trim() } : {}),
              readings: readings.map(
                ({
                  rowKey: _rowKey,
                  label: _label,
                  unitPrice: _unitPrice,
                  litresSold: _litresSold,
                  salesValue: _salesValue,
                  ...reading
                }) => ({
                  ...reading,
                  // Not entered yet means still equal to the opening; never an empty number.
                  closingReading: reading.closingReading.trim() || reading.openingReading,
                }),
              ),
            },
          },
          {
            commandType: 'SavePaymentAllocations',
            values: {
              payments: savablePayments(payments).map(({ rowKey, ...payment }) => ({
                ...payment,
                // The line keeps the same key after it is saved, so the screen stays where it is.
                id: payment.id ?? rowKey,
                reference: payment.reference || undefined,
                note: payment.note || undefined,
                customerAccountId: ACCOUNT_TYPE_FOR_METHOD[payment.method]
                  ? payment.customerAccountId || undefined
                  : undefined,
                beneficiaryName:
                  payment.method === 'STAFF_OR_MANAGEMENT_FUEL'
                    ? payment.beneficiaryName.trim() || undefined
                    : undefined,
              })),
            },
          },
          {
            commandType: 'SaveExpenses',
            values: {
              expenses: savableExpenses(expenses).map(({ rowKey, ...expense }) => ({
                ...expense,
                // The line keeps the same key after it is saved, so the screen stays where it is.
                id: expense.id ?? rowKey,
                personPaid: expense.personPaid || undefined,
                reference: expense.reference || undefined,
              })),
            },
          },
          ...(cashCounted.trim()
            ? [
                {
                  commandType: 'SaveCashDeclaration',
                  values: { countedCash: cashCounted.trim() },
                },
              ]
            : []),
          {
            commandType: 'SaveVarianceExplanations',
            values: {
              explanations: Object.fromEntries(
                Object.entries(explanations).filter(([, explanation]) => explanation.trim()),
              ),
            },
          },
        ];
        // Each part replaces only its own rows on the server, so a part that has not changed since
        // it was last saved is left out: one Continue usually sends one part, not six.
        const changed = parts.filter(
          (part) => lastSent.current.get(part.commandType) !== JSON.stringify(part.values),
        );
        if (changed.length === 0) {
          if (editCount.current === editsAtStart) setDirty(false);
          return Math.max(versionRef.current ?? 0, record.version);
        }
        saveJournal.current = {
          saveAttemptId: createDraftSaveAttemptId(),
          commands: changed,
          nextIndex: 0,
          version: Math.max(versionRef.current ?? 0, record.version),
        };
      }
      const journal = saveJournal.current;
      if (!journal) throw new Error('The draft save could not be prepared. Refresh and try again.');
      for (let index = journal.nextIndex; index < journal.commands.length; index += 1) {
        const command = journal.commands[index];
        if (!command) continue;
        const key = draftSaveCommandKey({
          reconciliationId: activeReconciliationId ?? 'new',
          saveAttemptId: journal.saveAttemptId,
          commandIndex: index,
          commandType: command.commandType,
        });
        const result = await sendCommand(
          command.commandType,
          { ...common, expectedVersion: journal.version, ...command.values },
          key,
          behind,
        );
        journal.version = result.version ?? journal.version + 1;
        journal.nextIndex = index + 1;
        versionRef.current = Math.max(versionRef.current ?? 0, journal.version);
        lastSent.current.set(command.commandType, JSON.stringify(command.values));
      }
      saveJournal.current = undefined;
      // Anything typed while this save ran is still unsaved, and stays on screen.
      const typedSince = () => editCount.current !== editsAtStart;
      if (!typedSince()) {
        setDirty(false);
        clearLocalDraft(draftKey);
      }
      if (!behind) setNotice('Draft saved to the server.');
      if (announce) toast.success('Saved. Your figures are stored and nothing has been sent yet.');
      // The totals and differences are worked out on the server, so they are read back.
      await load({ quiet: true, behind, replaceTyped: () => !typedSince() });
      return journal.version;
    } catch (cause) {
      const journal = saveJournal.current;
      if (cause instanceof OfflineError && journal && keepSaveForLater(journal)) {
        saveJournal.current = undefined;
        // What waits on this device is sent as a whole later; the next save sends every part.
        lastSent.current.clear();
        setDirty(false);
        clearLocalDraft(draftKey);
        savedForLater.current = true;
        setNotice(
          'There is no connection. Your entries are kept on this device and will be sent when you are back online.',
        );
        return null;
      }
      const message = cause instanceof Error ? cause.message : 'The draft could not be saved.';
      const conflicted = message.includes('changed elsewhere') || message.includes('locked');
      saveJournal.current = undefined;
      lastSent.current.clear();
      if (behind && !conflicted) {
        // Keep everything typed; take the person back to the answer that was refused, with why.
        setDirty(true);
        setError(message);
        setErrorFix(errorFixFor(message, cause));
        wizard.show(behindFrom);
        wizard.setProblem(message);
        return null;
      }
      setError(message);
      setErrorFix(errorFixFor(message, cause));
      if (conflicted) setConflict(true);
      await load({ quiet: behind, behind });
      setError(message);
      if (conflicted) setConflict(true);
      if (behind) wizard.show(behindFrom);
      setNotice(
        'That did not save. We reloaded what is saved on the server. Check your entries and try again.',
      );
      return null;
    } finally {
      if (!behind) setBusy(false);
    }
  }
  useEffect(() => {
    latestSave.current = saveDraft;
  });

  async function startShift() {
    setBusy(true);
    setError(undefined);
    try {
      await sendCommand('StartShift', {
        tenantId: context.tenantId,
        stationId: context.stationId,
        businessDayId: context.businessDayId,
        shiftId: context.shiftId,
        expectedVersion: operation?.shift.version ?? 0,
        plannedStartAt: operation?.shift.plannedStartAt,
        plannedEndAt: operation?.shift.plannedEndAt,
      });
      await load();
      setNotice('Shift started.');
      toast.success('Shift started. You can now enter the figures.');
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'The shift could not be opened.';
      setError(message);
      setErrorFix(errorFixFor(message, cause));
    } finally {
      setBusy(false);
    }
  }

  /**
   * An approved report is then posted and locked, one command each, so every server check and
   * permission still applies. Each step is taken only if this person may take it; any refusal
   * stops the chain and leaves the report as it is, never undoing the approval. Returns whether the
   * report ended up locked.
   */
  async function postAndLockReport(strict = false): Promise<boolean> {
    if (!activeReconciliationId) return false;
    return settleReport({
      strict,
      readReport: async () => {
        const response = await fetch(
          `/api/forecourt/reconciliations/${activeReconciliationId}?tenantId=${encodeURIComponent(context.tenantId)}&stationId=${encodeURIComponent(context.stationId)}`,
          { cache: 'no-store' },
        );
        return response.ok ? ((await response.json()) as RecordData) : null;
      },
      send: async (next) => {
        await sendCommand(next.commandType, {
          tenantId: context.tenantId,
          stationId: context.stationId,
          revisionId: next.revisionId,
          expectedVersion: next.expectedVersion,
        });
      },
    });
  }

  /** The "Post and lock this report" button: the same steps, with any refusal shown. */
  async function settleReportNow() {
    setBusy(true);
    setError(undefined);
    try {
      await postAndLockReport(true);
      const dayLocked = await lockDayIfReady();
      await load();
      const done = dayLocked
        ? 'The report is posted and locked, and so is the business day.'
        : 'The report is posted and locked.';
      setNotice(done);
      toast.success(done);
    } catch (cause) {
      const failure = cause as OperationsFailure;
      if (failure.status === 403 && failure.code === 'STEP_UP_REQUIRED') {
        setSettleStepUp(true);
      } else {
        const message = cause instanceof Error ? cause.message : 'The report could not be posted.';
        setError(message);
        setErrorFix(errorFixFor(message, cause));
      }
    } finally {
      setBusy(false);
    }
  }

  /**
   * The owner's approval also locks the day when the day is closed and nothing blocks it. The
   * identity check done for the approval covers the lock. Any refusal leaves the day closed, with
   * the Lock button on Daily Operations as before; the approval itself is never undone.
   */
  async function lockDayIfReady(): Promise<boolean> {
    try {
      // The day can only be locked once its report is posted, so that comes first.
      if (!(await postAndLockReport())) return false;
      const params = new URLSearchParams({
        tenantId: context.tenantId,
        stationId: context.stationId,
        businessDayId: context.businessDayId,
      });
      const response = await fetch(`/api/forecourt/operations/overview?${params}`, {
        cache: 'no-store',
      });
      if (!response.ok) return false;
      const day = dayReadyToLock((await response.json()) as LockCheckOverview);
      if (!day) return false;
      await sendCommand('LockBusinessDay', {
        tenantId: context.tenantId,
        stationId: context.stationId,
        businessDayId: day.id,
        expectedVersion: day.version,
      });
      return true;
    } catch {
      return false;
    }
  }

  /** True when the server already holds this record as submitted (a stale page pressed Submit). */
  async function alreadySubmitted() {
    try {
      const response = await fetch(
        `/api/forecourt/reconciliations/${activeReconciliationId}?tenantId=${encodeURIComponent(context.tenantId)}&stationId=${encodeURIComponent(context.stationId)}`,
        { cache: 'no-store' },
      );
      if (!response.ok) return false;
      const body = (await response.json()) as {
        state?: string;
        reconciliation?: { state?: string };
      };
      return (body.state ?? body.reconciliation?.state) === 'SUBMITTED';
    } catch {
      return false;
    }
  }

  async function transition(
    commandType: string,
    values: Record<string, unknown> = {},
    savedVersion?: number,
    skipConfirmation = false,
  ) {
    if (!record || (dirty && savedVersion === undefined)) {
      setError('Save the current draft before changing its workflow state.');
      return;
    }
    if (
      commandType === 'ApproveProductionReconciliation' &&
      !skipConfirmation &&
      !(await confirm({
        title: 'Approve this reconciliation?',
        consequence:
          'The sales will be recorded and this report will be locked. If this is the last report of a closed day and nothing blocks it, the business day is locked too; otherwise the day stays closed and can be locked separately. Mistakes can only be fixed by a reversal.',
        confirmLabel: 'Approve reconciliation',
        tone: 'warning',
      }))
    ) {
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      await sendCommand(commandType, {
        tenantId: context.tenantId,
        stationId: context.stationId,
        reconciliationId: activeReconciliationId,
        expectedVersion: savedVersion ?? record.version,
        ...values,
      });
      await load();
      let done =
        commandType === 'SubmitProductionReconciliation'
          ? submitSuccessMessage(operation?.shift.state)
          : (TRANSITION_SUCCESS[commandType] ?? 'Workflow state updated.');
      if (commandType === 'ApproveProductionReconciliation' && (await lockDayIfReady())) {
        done = 'Approved, and the business day is locked.';
      }
      if (commandType === 'SubmitProductionReconciliation') {
        // The next-steps screen says it is submitted; no banner or pop-up repeats it.
        setJustSubmitted(true);
      } else {
        setNotice(done);
        toast.success(done);
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (cause) {
      const failure = cause as OperationsFailure;
      if (
        commandType === 'ApproveProductionReconciliation' &&
        failure.status === 403 &&
        failure.code === 'STEP_UP_REQUIRED'
      ) {
        setStepUpRetry({ values, savedVersion });
      } else if (
        commandType === 'SubmitProductionReconciliation' &&
        failure.status === 409 &&
        (await alreadySubmitted())
      ) {
        // This page was out of date: the shift was submitted already (another tab or a second
        // press). Say so by showing where it is now, not an error.
        await load();
        setJustSubmitted(true);
      } else {
        const message = cause instanceof Error ? cause.message : 'The workflow transition failed.';
        setError(message);
        setErrorFix(errorFixFor(message, cause));
        if (message.includes('changed elsewhere') || message.includes('locked')) setConflict(true);
      }
    } finally {
      setBusy(false);
    }
  }

  // Stage 1 of offline drafts: a copy of the unsent entries is kept on this device, so a dropped
  // connection or a closed tab does not lose them. It is offered back, never applied silently.
  const draftKey = draftStorageKey([
    'daily',
    operation?.viewerMembershipId,
    context.tenantId,
    context.stationId,
    activeReconciliationId ?? 'new',
    context.shiftId,
  ]);
  const draftBase = String(record?.version ?? 'new');
  const [restorable, setRestorable] = useState<StoredDraft<LocalDraftData> | null>(null);
  useEffect(() => {
    if (loading || dirty) return;
    void Promise.resolve().then(() =>
      setRestorable(loadLocalDraft<LocalDraftData>(draftKey, draftBase)),
    );
  }, [draftKey, draftBase, loading, dirty]);
  useEffect(() => {
    if (!dirty) return;
    const timer = window.setTimeout(
      () =>
        saveLocalDraft<LocalDraftData>(draftKey, draftBase, {
          readings,
          payments,
          expenses,
          attendantIds,
          cashCounted,
          explanations,
        }),
      500,
    );
    return () => window.clearTimeout(timer);
  }, [
    dirty,
    draftKey,
    draftBase,
    readings,
    payments,
    expenses,
    attendantIds,
    cashCounted,
    explanations,
  ]);
  function restoreLocalDraft() {
    if (!restorable) return;
    setReadings(restorable.data.readings);
    setPayments(restorable.data.payments);
    setExpenses(restorable.data.expenses);
    setAttendantIds(restorable.data.attendantIds);
    setCashCounted(restorable.data.cashCounted);
    setExplanations(restorable.data.explanations);
    setDirty(true);
    setRestorable(null);
    setNotice('Your earlier entries were restored. They are not saved to the server yet.');
  }
  function discardLocalDraft() {
    clearLocalDraft(draftKey);
    setRestorable(null);
  }

  // Stage 2: a save that could not reach the server waits on this device and is sent again, with
  // the same idempotency keys, when the connection returns.
  const outboxKey = outboxStorageKey([
    'daily',
    operation?.viewerMembershipId,
    context.tenantId,
    context.stationId,
  ]);
  const [queued, setQueued] = useState<QueuedSave[]>([]);
  const [sending, setSending] = useState(false);
  const refreshQueued = useCallback(() => setQueued(listQueued(outboxKey)), [outboxKey]);
  function keepSaveForLater(journal: DraftSaveJournal): boolean {
    const common = {
      tenantId: context.tenantId,
      stationId: context.stationId,
      reconciliationId: activeReconciliationId,
    };
    const kept = enqueueSave(outboxKey, {
      id: journal.saveAttemptId,
      url: '/api/forecourt/commands',
      label: `Daily report ${operation?.businessDay.date ?? ''}`.trim(),
      version: journal.version,
      nextIndex: journal.nextIndex,
      steps: journal.commands.map((command, index) => ({
        commandType: command.commandType,
        body: { commandType: command.commandType, ...common, ...command.values },
        idempotencyKey: draftSaveCommandKey({
          reconciliationId: activeReconciliationId ?? 'new',
          saveAttemptId: journal.saveAttemptId,
          commandIndex: index,
          commandType: command.commandType,
        }),
      })),
    });
    if (kept) refreshQueued();
    return kept;
  }
  const sendQueued = useCallback(async () => {
    setSending(true);
    try {
      const outcome = await syncQueued(outboxKey, async (step, version, save) => {
        let response: Response;
        try {
          response = await fetch(save.url, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'idempotency-key': step.idempotencyKey,
            },
            body: JSON.stringify({ ...step.body, expectedVersion: version }),
          });
        } catch {
          return { kind: 'retry' } satisfies StepResult;
        }
        const body: unknown = await response.json().catch(() => ({}));
        if (response.ok) {
          const next = (body as CommandResult).version;
          return { kind: 'ok', version: typeof next === 'number' ? next : null } as StepResult;
        }
        return classifyFailure(response.status, errorFromResponse(response.status, body).message);
      });
      refreshQueued();
      if (outcome.sent.length > 0) {
        setNotice('Entries that were waiting on this device have now been saved to the server.');
        await load();
      }
    } finally {
      setSending(false);
    }
  }, [outboxKey, refreshQueued, load]);
  useEffect(() => {
    if (loading || typeof window === 'undefined') return;
    void Promise.resolve().then(() => {
      refreshQueued();
      if (listQueued(outboxKey).some((save) => save.status === 'WAITING')) void sendQueued();
    });
    const onOnline = () => void sendQueued();
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [loading, outboxKey, refreshQueued, sendQueued]);
  const savedForLater = useRef(false);
  const [unsavedDips, setUnsavedDips] = useState<string[]>([]);
  const typedDip = useRef<TypedDip | null>(null);
  const registerDipSave = useCallback((dip: TypedDip | null) => {
    typedDip.current = dip;
  }, []);
  /** Tanks whose dip is being saved behind the screen: answered, though the sheet does not show it yet. */
  const dipsSaving = useRef(new Set<string>());
  /** Why the last dip was refused, to say so when it was saved behind the screen. */
  const dipRefusal = useRef<string | null>(null);
  const noteDipRefused = useCallback((_tankId: string, message: string) => {
    dipRefusal.current = message;
  }, []);

  async function goToStep(next: number) {
    if (
      step === 1 &&
      next > 1 &&
      editable &&
      readings.some((reading) => !reading.closingReading.trim())
    ) {
      setError('Enter the closing reading for every pump before you continue.');
      return;
    }
    if (step === STEPS.indexOf('Tank dips') && next > step && editable && unsavedDips.length > 0) {
      setError(
        `Save the ${unsavedDips.join(' and ')} dip before you continue. Press Save dip beside it.`,
      );
      return;
    }
    if (dirty && editable) {
      const saved = await saveDraft();
      if (saved === null && !savedForLater.current) return;
    }
    setStep(Math.max(0, Math.min(next, STEPS.length - 1)));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  // The way to put the shown problem right: a link to the page that fixes it, or a jump to the
  // step of this workspace where it can be corrected.
  const errorAction = errorFix && errorFix.message === error ? errorFix.fix : undefined;
  async function closeShiftNow() {
    const agreed = await confirm({
      title: 'Close this shift?',
      consequence:
        'The pump readings become the official meter records for the shift, and the shift is finished. This cannot be undone from here.',
      confirmLabel: 'Close shift',
      tone: 'warning',
    });
    if (!agreed) return;
    setBusy(true);
    try {
      const params = new URLSearchParams({
        tenantId: context.tenantId,
        stationId: context.stationId,
        businessDayId: context.businessDayId,
        shiftId: context.shiftId,
      });
      const overviewResponse = await fetch(`/api/forecourt/operations/overview?${params}`, {
        cache: 'no-store',
      });
      if (!overviewResponse.ok)
        throw new Error('The shift could not be found. Refresh and try again.');
      const overview = (await overviewResponse.json()) as {
        shifts: Array<{ id: string; state: string; version: number; attendantCount?: number }>;
        actions?: { MarkNotOperated?: { canExecute?: boolean } };
      };
      const shift = overview.shifts.find((candidate) => candidate.id === context.shiftId);
      if (!shift) throw new Error('The shift could not be found. Refresh and try again.');
      const base = {
        tenantId: context.tenantId,
        stationId: context.stationId,
        businessDayId: context.businessDayId,
        shiftId: context.shiftId,
      };
      const send = async (commandType: string, expectedVersion: number) => {
        const response = await fetch('/api/forecourt/commands', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'idempotency-key': `close-shift-${commandType}-${context.shiftId}-${crypto.randomUUID()}`,
            [OWN_ERRORS_HEADER]: '1',
          },
          body: JSON.stringify({ commandType, ...base, expectedVersion }),
        });
        if (!response.ok) {
          const body = (await response.json().catch(() => ({}))) as {
            error?: string;
            message?: string;
            details?: Record<string, unknown>;
          };
          const problem = dailyOperationsProblem(response.status, body.error, body.message, {
            details: body.details,
            attendantCount: shift.attendantCount,
            shiftState: shift.state,
            canMarkNotOperated: overview.actions?.MarkNotOperated?.canExecute === true,
          });
          throw Object.assign(new Error(problem.message), { fix: problem.fix });
        }
      };
      if (shift.state === 'OPEN') {
        await send('CloseMeters', shift.version);
        await send('CompleteShift', shift.version + 1);
      } else if (shift.state === 'METER_CLOSED') {
        await send('CompleteShift', shift.version);
      }
      setError(undefined);
      setErrorFix(undefined);
      toast.success('Shift closed. You can approve now.');
      await load();
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'The shift could not be closed.';
      setError(message);
      setErrorFix(errorFixFor(message, cause));
    } finally {
      setBusy(false);
    }
  }

  async function markNotOperatedNow() {
    const agreed = await confirm({
      title: 'Mark this shift as not operated?',
      consequence:
        'Use this only if nobody worked this shift. It will not count towards the day. This cannot be undone from here.',
      confirmLabel: 'Mark as not operated',
      tone: 'warning',
    });
    if (!agreed) return;
    setBusy(true);
    try {
      const params = new URLSearchParams({
        tenantId: context.tenantId,
        stationId: context.stationId,
        businessDayId: context.businessDayId,
        shiftId: context.shiftId,
      });
      const overviewResponse = await fetch(`/api/forecourt/operations/overview?${params}`, {
        cache: 'no-store',
      });
      if (!overviewResponse.ok)
        throw new Error('The shift could not be found. Refresh and try again.');
      const overview = (await overviewResponse.json()) as {
        shifts: Array<{ id: string; version: number }>;
      };
      const shift = overview.shifts.find((candidate) => candidate.id === context.shiftId);
      if (!shift) throw new Error('The shift could not be found. Refresh and try again.');
      await sendCommand(
        'MarkNotOperated',
        {
          tenantId: context.tenantId,
          stationId: context.stationId,
          businessDayId: context.businessDayId,
          shiftId: context.shiftId,
          expectedVersion: shift.version,
          reason: 'No attendants worked this shift.',
        },
        `mark-not-operated-${context.shiftId}-${crypto.randomUUID()}`,
      );
      setError(undefined);
      setErrorFix(undefined);
      toast.success('Shift marked as not operated.');
      await load();
    } catch (cause) {
      const message =
        cause instanceof Error ? cause.message : 'The shift could not be marked as not operated.';
      setError(message);
      setErrorFix(errorFixFor(message, cause));
    } finally {
      setBusy(false);
    }
  }

  const errorFixButton = errorAction ? (
    errorAction.kind === 'close-shift' ? (
      <Button onClick={() => void closeShiftNow()} loading={busy}>
        {errorAction.label}
      </Button>
    ) : errorAction.kind === 'mark-not-operated' ? (
      <Button onClick={() => void markNotOperatedNow()} loading={busy}>
        {errorAction.label}
      </Button>
    ) : errorAction.kind === 'link' ? (
      <Link className="button button-primary" href={errorAction.href}>
        {errorAction.label}
      </Link>
    ) : (
      <Button
        onClick={() => {
          setError(undefined);
          setStep(errorAction.step);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
      >
        {errorAction.label}
      </Button>
    )
  ) : undefined;

  async function submitForReview() {
    // saveDraft waits for anything still saving behind the screen, then sends what is left (often
    // nothing) and gives the newest version, so the submit never races a save.
    const saved = await saveDraft();
    if (saved !== null) await transition('SubmitProductionReconciliation', {}, saved);
  }

  const editable = isEditableDailyOperationsState(record?.state);
  const visitingAttendants = operation?.otherAttendants ?? [];
  const liveCash = liveCashFigures(payments, expenses, cashCounted);
  const liveSales = record
    ? liveSalesFigures(record.totals.expectedSales, readings, payments)
    : null;
  const state = record?.state ?? 'NOT_STARTED';
  const requiresSalesExplanation = record ? !isZero(record.totals.salesVariance) : false;
  const requiresCashExplanation = record ? !isZero(record.totals.cashVariance) : false;
  const requiresStockExplanation = record
    ? Object.values(record.totals.stockVariance).some((value) => !isZero(value))
    : false;
  // A button is shown only when the server says this person may use it: a supervisor never sees
  // Return, and the person who submitted never sees Approve.
  const inReview = role === 'MANAGEMENT' && state === 'SUBMITTED';
  const mayReturn = inReview && record?.canReturn === true;
  const mayApprove = inReview && record?.canApprove === true && !record.approvalBlocked;
  const approvalWaitsForSomeoneElse =
    inReview && record?.canApprove === true && Boolean(record.approvalBlocked);
  const requiresApproverNote = mayApprove && Boolean(record?.requiresApproverNote);
  // Whatever stops an approval or a return is shown right beside those buttons, where the person is
  // looking, instead of only in the banner at the top of the page.
  const reviewErrorHere = Boolean(error) && (mayApprove || mayReturn);
  useEffect(() => {
    if (reviewErrorHere) {
      document
        .getElementById('review-error')
        ?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }, [reviewErrorHere, error]);

  const checklist = record
    ? [
        {
          label: 'Closing reading entered for every pump',
          ok: readings.length > 0 && readings.every((item) => item.closingReading.trim() !== ''),
        },
        { label: 'Payments added', ok: payments.length > 0 },
        { label: 'Cash counted', ok: cashCounted.trim() !== '' },
        {
          label: 'A dip recorded for every tank',
          ok: record.tanks.every((tank) => record.dips.some((dip) => dip.tankId === tank.tankId)),
        },
        {
          label: 'Differences explained',
          ok: allDifferencesExplained(
            {
              SALES: requiresSalesExplanation,
              CASH: requiresCashExplanation,
              STOCK: requiresStockExplanation,
            },
            explanations,
          ),
        },
      ]
    : [];

  /* ---- One question per screen: whoever is entering a shift's figures (#253). Supervisor, owner or
     manager alike: a draft or returned record is being filled in, so it gets the same questions.
     A submitted or locked record is reviewed, and keeps the stepped overview. ---- */
  const wizardMode = editable && Boolean(record);
  const showNext = justSubmitted && state === 'SUBMITTED' && Boolean(record);
  // Pumps in the order they stand on the forecourt, as on the old screen.
  const orderedReadings = useMemo(() => {
    const place = (nozzleId: string) => {
      const item = operation?.availableReadings.find(
        (candidate) => candidate.nozzleId === nozzleId,
      );
      return item ? `${item.pumpNumber}.${item.nozzleNumber}` : '';
    };
    return [...readings].sort((a, b) =>
      place(a.nozzleId).localeCompare(place(b.nozzleId), undefined, { numeric: true }),
    );
  }, [readings, operation]);
  // A difference is asked about when it needs explaining, or when something was already written.
  const explainKey = (['SALES', 'CASH', 'STOCK'] as const)
    .filter((category) => {
      const required =
        category === 'SALES'
          ? requiresSalesExplanation
          : category === 'CASH'
            ? requiresCashExplanation
            : requiresStockExplanation;
      return required || (explanations[category] ?? '').trim() !== '';
    })
    .join(',');
  const tankIds = (record?.tanks ?? []).map((tank) => tank.tankId);
  const tankKey = tankIds.join(',');
  const readingKey = orderedReadings.map((reading) => reading.rowKey).join(',');
  const expenseRowKey = expenses.map((expense) => expense.rowKey).join(',');
  const hasVisiting = visitingAttendants.length > 0;
  // The first line of cash and of card is asked on its own screen; every other line comes after.
  const namedLines = new Map(
    NAMED_PAYMENTS.flatMap((method) => {
      const line = payments.find((item) => item.method === method);
      return line ? [[line.rowKey, method] as const] : [];
    }),
  );
  const extraPayments = payments.filter((item) => !namedLines.has(item.rowKey));
  const extraKey = extraPayments.map((item) => item.rowKey).join(',');
  const whoKey = extraPayments
    .filter((item) => {
      const needs = paymentNeeds(item.method);
      return needs.customer || needs.beneficiary;
    })
    .map((item) => item.rowKey)
    .join(',');
  const screens = useMemo(
    () =>
      buildScreens({
        hasVisiting,
        pumpIds: readingKey ? readingKey.split(',') : [],
        namedPayments: NAMED_PAYMENTS,
        paymentKeys: extraKey ? extraKey.split(',') : [],
        paymentWho: whoKey ? whoKey.split(',') : [],
        expenseKeys: expenseRowKey ? expenseRowKey.split(',') : [],
        tankIds: tankKey ? tankKey.split(',') : [],
        explain: (explainKey ? explainKey.split(',') : []) as Difference[],
      }),
    [hasVisiting, readingKey, extraKey, whoKey, expenseRowKey, tankKey, explainKey],
  );
  /** What shows in the closing box: nothing until the person types, even though it starts level with the opening. */
  const shownClosing = (reading: {
    rowKey: string;
    openingReading: string;
    closingReading: string;
  }) =>
    !closingTouched.has(reading.rowKey) &&
    reading.closingReading.trim() !== '' &&
    Number(reading.closingReading) === Number(reading.openingReading)
      ? ''
      : reading.closingReading;

  // Landing: the screen in the address if there is one, otherwise the first unanswered question.
  useEffect(() => {
    if (!wizardMode || wizardResumed.current || loading || !record) return;
    wizardResumed.current = true;
    const fromAddress = new URL(window.location.href).searchParams.get('screen');
    const target =
      fromAddress && screens.some((screen) => screen.id === fromAddress)
        ? fromAddress
        : resumeScreen(screens, {
            team: record.attendants.length > 0,
            pumps: new Set(
              orderedReadings
                .filter((reading) => shownClosing(reading) !== '')
                .map((reading) => reading.rowKey),
            ),
            payments: new Set(
              payments.filter((payment) => payment.amount.trim() !== '').map((p) => p.rowKey),
            ),
            paymentsDone: payments.length > 0 || isZero(record.totals.expectedSales),
            cash: cashCounted.trim() !== '',
            tanks: new Set(record.dips.map((dip) => dip.tankId)),
            explained: new Set(
              (['SALES', 'CASH', 'STOCK'] as const).filter(
                (category) => (explanations[category] ?? '').trim() !== '',
              ),
            ),
          });
    if (target !== wizard.step) wizard.show(target);
  });
  // The screen is kept in the address, so a refresh stays where it was.
  useEffect(() => {
    if (!wizardMode || !wizardResumed.current) return;
    const url = new URL(window.location.href);
    url.searchParams.set('screen', wizard.step);
    url.searchParams.delete('step');
    if (url.href !== window.location.href)
      window.history.replaceState(window.history.state, '', url);
  }, [wizardMode, wizard.step]);

  // Each question opens with the cursor in its box, so a figure is typed and Enter pressed.
  useEffect(() => {
    if (!wizardMode) return;
    const timer = setTimeout(() => {
      document
        .querySelector<HTMLElement>(
          '.entry-flow input:not([type=checkbox]):not([type=radio]):not([type=file]), .entry-flow textarea, .entry-flow select',
        )
        ?.focus({ preventScroll: true });
    }, 60);
    return () => clearTimeout(timer);
  }, [wizardMode, wizard.step]);

  /**
   * Shows the screen at once and saves what has been typed behind it. If that save is refused, the
   * person is brought back to the screen they left, with the reason.
   */
  function goScreen(id: string) {
    if (dirty && editable) {
      const from = wizard.step;
      saveQueue.run(async () => {
        const saved = await latestSave.current(false, from);
        return saved !== null || savedForLater.current;
      });
    }
    wizard.setErrors({});
    wizard.setProblem(null);
    wizard.show(id);
  }

  /** Leaving from the first screen: the figures so far are saved, then back to Daily Operations. */
  async function leaveFigures() {
    if (dirty && editable) {
      const saved = await saveDraft();
      if (saved === null && !savedForLater.current) return;
    }
    router.push(
      dailyDayHref({
        tenantId: context.tenantId,
        stationId: context.stationId,
        businessDayId: context.businessDayId,
        shiftId: context.shiftId,
      }),
    );
  }

  /** Checks the answer on the screen showing, then moves on to the next one. */
  async function continueFromScreen(id: string) {
    const [kind, key] = id.split(':') as [string, string | undefined];
    const stop = (errors: Record<string, string>, problem: string | null = null) => {
      wizard.setErrors(errors);
      wizard.setProblem(problem);
    };
    stop({});
    if (kind === 'team') {
      // Nobody ticked: ask once, then let the day go on without anyone named.
      if (attendantIds.length === 0 && ((operation?.attendants.length ?? 0) > 0 || hasVisiting)) {
        if (!noOneAsked) {
          setNoOneAsked(true);
          return stop({}, 'No one is ticked. Continue without?');
        }
      }
    } else if (kind === 'pump') {
      const reading = readings.find((item) => item.rowKey === key);
      if (reading) {
        const checked = checkClosing(shownClosing(reading), reading.openingReading);
        if (!checked.ok) return stop({ closing: checked.message });
        if (!reading.sellingPriceId) {
          return stop(
            {},
            'No selling price was in force for this fuel on this day. Ask your manager before continuing.',
          );
        }
      }
    } else if (kind === 'payname') {
      // Empty is a real answer: nobody paid this way.
      const line = payments.find((item) => item.method === key);
      if (line && line.amount.trim() !== '') {
        const checked = checkMoney(line.amount);
        if (!checked.ok) return stop({ amount: checked.message });
      }
    } else if (kind === 'paywho' || kind === 'payment') {
      const line = payments.find((item) => item.rowKey === key);
      if (line) {
        // Who is asked on one screen and how much on the next; each checks only its own answer.
        const problems = checkPaymentLine(
          kind === 'paywho'
            ? { ...line, amount: '1' }
            : { ...line, customerAccountId: 'x', beneficiaryName: 'x' },
        );
        if (Object.keys(problems).length > 0) return stop(problems);
      }
    } else if (kind === 'expense') {
      const line = expenses.find((item) => item.rowKey === key);
      if (line && line.category.trim() === '') {
        return stop({ category: 'Say what the money was for.' });
      }
    } else if (kind === 'expenseamt') {
      const line = expenses.find((item) => item.rowKey === key);
      if (line) {
        const checked = checkMoney(line.amount);
        if (!checked.ok) return stop({ amount: checked.message });
      }
    } else if (kind === 'cash') {
      const checked = checkCashCounted(cashCounted);
      if (!checked.ok) return stop({ cash: checked.message });
    } else if (kind === 'tank') {
      // A dip that was typed is saved by Continue itself, so there is no separate button to press.
      // The figure is checked here; it is stored behind the next screen, in turn with the other
      // saves (the dip is linked to the sheet by its version). If the server refuses it, the
      // person is brought back to this tank with the reason.
      let justSaved = false;
      const dip = typedDip.current;
      if (unsavedDips.length > 0 && dip) {
        if (!dip.check()) return;
        const tankId = key ?? '';
        dipsSaving.current.add(tankId);
        saveQueue.run(async () => {
          dipRefusal.current = null;
          const saved = await dip.save();
          dipsSaving.current.delete(tankId);
          if (!saved) {
            wizard.show(id);
            wizard.setProblem(
              dipRefusal.current ?? 'The dip could not be saved. Type it again, then Continue.',
            );
          }
          return saved;
        });
        justSaved = true;
      }
      // Every tank needs a dip before the shift can be submitted, so none can be skipped here.
      const tank = record?.tanks.find((item) => item.tankId === key);
      if (
        !justSaved &&
        tank &&
        !dipsSaving.current.has(tank.tankId) &&
        !record?.dips.some((saved) => saved.tankId === tank.tankId)
      ) {
        return stop(
          {},
          `Record a dip for ${tankName(tank, record?.tanks ?? [])} before you continue.`,
        );
      }
    } else if (kind === 'explain') {
      if ((explanations[key ?? ''] ?? '').trim() === '') {
        return stop({ explain: 'Write a few words to explain the difference.' });
      }
    }
    const target = neighbourScreen(screens, id, 1);
    if (target) await goScreen(target.id);
  }

  if (loading)
    return (
      <>
        {notice ? (
          <div className="state state-success" role="status" aria-live="polite">
            {notice}
          </div>
        ) : null}
        <LoadingState label="Loading daily operations" />
      </>
    );
  if (error && !operation) {
    return (
      <ErrorState
        title="Operations unavailable"
        message={error}
        action={errorFixButton ?? <Button onClick={() => void load()}>Retry</Button>}
        secondaryAction={
          errorFixButton ? <Button onClick={() => void load()}>Retry</Button> : undefined
        }
      />
    );
  }
  if (!operation) return null;

  if (!record) {
    return (
      <div className="daily-operations-workspace" aria-label="Daily station operations workspace">
        <div className="page-header">
          <div>
            <p className="lede">
              {operation.station.name} · {formatBusinessDate(operation.businessDay.date)} ·{' '}
              {formatStatusLabel(operation.shift.state)} shift
            </p>
          </div>
          <StatusBadge tone={dailyOperationsStatusTone(operation.shift.state)}>
            {formatStatusLabel(operation.shift.state)}
          </StatusBadge>
        </div>
        {error ? (
          <ErrorState
            message={error}
            action={errorFixButton ?? <Button onClick={() => void load()}>Retry</Button>}
            secondaryAction={
              errorFixButton ? <Button onClick={() => void load()}>Retry</Button> : undefined
            }
          />
        ) : null}
        <p className="muted-small">
          Got the supervisor&apos;s WhatsApp message?{' '}
          <Link href="/operations/daily/check-message">Check it before you enter it</Link>.
        </p>
        <Card
          as="section"
          className="panel profit-panel cash-panel operations-start-card"
          aria-labelledby="operations-start-title"
        >
          <SectionHeading
            asTip={role === 'MANAGEMENT'}
            title="Start today's reconciliation"
            headingId="operations-start-title"
            detail="You will enter the pump readings, how customers paid, expenses and the cash count, one step at a time. Everything is saved as you go."
          />
          <dl className="operational-summary">
            <div>
              <dt>Station</dt>
              <dd>{operation.station.name}</dd>
            </div>
            <div>
              <dt>Business day</dt>
              <dd>
                {formatBusinessDate(operation.businessDay.date)} ·{' '}
                {formatStatusLabel(operation.businessDay.state)}
              </dd>
            </div>
            <div>
              <dt>Shift</dt>
              <dd>{formatStatusLabel(operation.shift.state)}</dd>
            </div>
          </dl>
          {operation.shift.state === 'PLANNED' ? (
            <p className="panel-detail">This shift has not started. Start it first, then begin.</p>
          ) : null}
          <div className="form-actions">
            {operation.shift.state === 'PLANNED' ? (
              <Button variant="secondary" onClick={() => void startShift()} loading={busy}>
                Start the shift
              </Button>
            ) : null}
            <Button variant="primary" onClick={() => void createDraft()} loading={busy}>
              Begin reconciliation
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  // A shift that has just opened asks for its opening readings first, and nothing else.
  if (
    record &&
    editable &&
    record.readings.length === 0 &&
    operation.shift.state === 'OPEN' &&
    activeReconciliationId
  ) {
    return (
      <OpeningReadingsEntry
        tenantId={context.tenantId}
        stationId={context.stationId}
        businessDayId={context.businessDayId}
        shiftId={context.shiftId}
        reconciliationId={activeReconciliationId}
        version={record.version}
        businessDate={operation.businessDay.date}
        pumps={operation.availableReadings.map((reading) => ({
          nozzleId: reading.nozzleId,
          pumpNumber: reading.pumpNumber,
          nozzleNumber: reading.nozzleNumber,
          productId: reading.productId,
          productName: reading.productName,
          sellingPriceId: reading.sellingPriceId,
          previousReading: reading.previousReading,
        }))}
        onSaved={() => load({ quiet: true })}
      />
    );
  }

  /** The one question of the figures that is showing (#253). */
  const figureScreen = () => {
    const here = screens[indexOfScreen(screens, wizard.step)]!;
    const [kind, key] = here.id.split(':') as [string, string | undefined];
    const previous = neighbourScreen(screens, here.id, -1);
    const frame = {
      ...screenPosition(screens, here.id),
      captureHeading: wizard.captureHeading,
    };
    const nav = {
      frame,
      busy,
      // These only run when a button is pressed; saving reads a ref, never during render.
      onBack: () => (previous ? goScreen(previous.id) : void leaveFigures()),
      onContinue: () => void continueFromScreen(here.id),
    };
    const errors = wizard.errors;
    const patchPayment = (rowKey: string, patch: Partial<Payment>) => {
      setDirty(true);
      setPayments((rows) =>
        rows.map((item) => (item.rowKey === rowKey ? { ...item, ...patch } : item)),
      );
    };
    const patchExpense = (rowKey: string, patch: Partial<Expense>) => {
      setDirty(true);
      setExpenses((rows) =>
        rows.map((item) => (item.rowKey === rowKey ? { ...item, ...patch } : item)),
      );
    };
    const methodChoices = (methods: readonly PaymentMethod[]) =>
      methods.map((method) => ({ value: method, label: methodLabels[method] }));
    const toggle = (id: string, checked: boolean) => {
      setDirty(true);
      setNoOneAsked(false);
      setAttendantIds((ids) => (checked ? [...ids, id] : ids.filter((item) => item !== id)));
    };

    if (kind === 'team') {
      return (
        <TeamScreen
          nav={noOneAsked ? { ...nav, continueLabel: 'Continue without' } : nav}
          title="Who worked this shift?"
          hint="Tick everyone who worked."
          people={operation.attendants}
          selected={attendantIds}
          onToggle={toggle}
          noneSetUp={
            operation.attendants.length === 0 && !hasVisiting
              ? {
                  addHref: `/settings?${new URLSearchParams({
                    tab: 'staff',
                    tenantId: context.tenantId,
                    stationId: context.stationId,
                    returnTo: `${dailyDayHref({
                      tenantId: context.tenantId,
                      stationId: context.stationId,
                      businessDayId: context.businessDayId,
                      shiftId: context.shiftId,
                    })}&screen=team`,
                  })}`,
                }
              : undefined
          }
          problem={wizard.problem}
        />
      );
    }
    if (kind === 'visiting') {
      return (
        <TeamScreen
          nav={nav}
          title="Did anyone cover from another station?"
          hint="Leave empty if nobody did."
          people={visitingAttendants}
          selected={attendantIds}
          onToggle={toggle}
        />
      );
    }
    if (kind === 'no-pumps') return <NoPumpsScreen nav={nav} />;
    if (kind === 'pump') {
      const reading = readings.find((item) => item.rowKey === key);
      if (!reading) return null;
      const index = orderedReadings.findIndex((item) => item.rowKey === reading.rowKey);
      const contextReading = operation.availableReadings.find(
        (item) => item.nozzleId === reading.nozzleId,
      );
      const typed = shownClosing(reading);
      const liveLitres =
        typed === '' ? null : liveLitresSold(reading.openingReading, reading.closingReading);
      const belowOpening = liveLitres?.startsWith('-') ?? false;
      const litresShown = belowOpening || typed === '' ? null : (liveLitres ?? reading.litresSold);
      const liveValue = belowOpening ? null : liveSalesValue(litresShown, reading.unitPrice);
      const valueShown = typed === '' ? undefined : (liveValue ?? reading.salesValue);
      const fuelUnit = record.tanks.find((tank) => tank.productId === reading.productId)?.unit;
      return (
        <PumpScreen
          nav={nav}
          pumpLabel={
            contextReading
              ? `Pump ${contextReading.pumpNumber}, nozzle ${contextReading.nozzleNumber}`
              : `Nozzle ${index + 1}`
          }
          fuelName={contextReading?.productName ?? reading.label ?? reading.nozzleId}
          opening={
            correctingOpening ? reading.openingReading : formatDecimal(reading.openingReading)
          }
          closing={typed}
          error={errors.closing}
          unit={quantityUnitShort(fuelUnit)}
          litresLabel={fuelUnit === 'KILOGRAMS' ? 'Kilograms sold' : 'Litres sold'}
          result={
            litresShown
              ? `${formatQuantity(litresShown, fuelUnit)}${valueShown ? ` · ${formatMoney(valueShown)}` : ''}`
              : ''
          }
          belowOpening={belowOpening}
          noPrice={!reading.sellingPriceId}
          onChange={(value) => {
            setDirty(true);
            // A refusal belongs to what was typed: once it is changed the old message is stale.
            if (errors.closing) wizard.setErrors({});
            setClosingTouched((touched) => new Set(touched).add(reading.rowKey));
            setReadings((rows) =>
              rows.map((item) =>
                item.rowKey === reading.rowKey ? { ...item, closingReading: value } : item,
              ),
            );
          }}
          correcting={correctingOpening}
          onChangeOpening={(value) => {
            setDirty(true);
            setReadings((rows) =>
              rows.map((item) =>
                item.rowKey === reading.rowKey
                  ? {
                      ...item,
                      openingReading: value,
                      // A pump that sold nothing keeps closing level with its opening.
                      closingReading:
                        Number(item.closingReading) === Number(item.openingReading)
                          ? value
                          : item.closingReading,
                    }
                  : item,
              ),
            );
          }}
          correctionButton={
            record.canCorrectOpening ? (
              correctingOpening ? (
                <div className="form-grid">
                  <Field
                    id="opening-correction-reason"
                    label="Why is the opening being corrected?"
                    hint="Kept in the audit trail with your name and the old reading."
                    required
                  >
                    <input
                      id="opening-correction-reason"
                      value={correctionReason}
                      onChange={(event) => setCorrectionReason(event.target.value)}
                    />
                  </Field>
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setCorrectingOpening(false);
                      setCorrectionReason('');
                      setReadings(record.readings.map(readingFromRecord));
                    }}
                  >
                    Cancel correction
                  </Button>
                </div>
              ) : null
            ) : null
          }
          correctionAction={
            record.canCorrectOpening && !correctingOpening ? (
              <Button variant="quiet" onClick={() => setCorrectingOpening(true)}>
                Fix Opening
              </Button>
            ) : null
          }
        />
      );
    }
    if (kind === 'payname') {
      const method = key as PaymentMethod;
      const line = payments.find((item) => item.method === method);
      return (
        <PaymentNameScreen
          nav={nav}
          title={NAMED_PAYMENT_TITLE[method] ?? `How much was paid by ${methodLabels[method]}?`}
          amount={line?.amount ?? ''}
          error={errors.amount}
          onAmount={(amount) => {
            setDirty(true);
            setPayments((rows) => {
              const existing = rows.find((item) => item.method === method);
              // Nothing typed means nobody paid this way, so there is no line at all.
              if (amount.trim() === '') return rows.filter((item) => item !== existing);
              if (existing) {
                return rows.map((item) => (item === existing ? { ...item, amount } : item));
              }
              return [
                ...rows,
                {
                  rowKey: newRowKey(),
                  method,
                  amount,
                  reference: '',
                  note: '',
                  customerAccountId: '',
                  beneficiaryName: '',
                },
              ];
            });
          }}
        />
      );
    }
    if (kind === 'payments-more') {
      const other = paymentMethods.filter((method) => !NAMED_PAYMENTS.includes(method));
      return (
        <AddMoreScreen
          nav={nav}
          title="Did customers pay any other way?"
          name="payment-way"
          choices={methodChoices(other)}
          doneLabel="No, that is all"
          onPick={(method) => {
            const rowKey = newRowKey();
            setDirty(true);
            setPayments((rows) => [
              ...rows,
              {
                rowKey,
                method: method as PaymentMethod,
                amount: '',
                reference: '',
                note: '',
                customerAccountId: '',
                beneficiaryName: '',
              },
            ]);
            wizard.setErrors({});
            const needs = paymentNeeds(method);
            wizard.show(
              needs.customer || needs.beneficiary ? `paywho:${rowKey}` : `payment:${rowKey}`,
            );
          }}
          onDone={() => void continueFromScreen(here.id)}
        />
      );
    }
    if (kind === 'paywho' || kind === 'payment') {
      const line = payments.find((item) => item.rowKey === key);
      if (!line) return null;
      const removeLine = () => {
        setDirty(true);
        setPayments((rows) => rows.filter((item) => item.rowKey !== line.rowKey));
        wizard.setErrors({});
        wizard.show('payments-more');
      };
      if (kind === 'paywho') {
        return (
          <PaymentWhoScreen
            nav={nav}
            method={line.method}
            customerAccountId={line.customerAccountId}
            beneficiaryName={line.beneficiaryName}
            customers={(record.customerAccounts ?? [])
              .filter((account) => account.accountType === ACCOUNT_TYPE_FOR_METHOD[line.method])
              .map((account) => ({
                value: account.id,
                label: `${account.name} · ${formatMoney(account.available)} available`,
              }))}
            errors={errors}
            onCustomer={(customerAccountId) => patchPayment(line.rowKey, { customerAccountId })}
            onBeneficiary={(beneficiaryName) => patchPayment(line.rowKey, { beneficiaryName })}
            onRemove={removeLine}
          />
        );
      }
      return (
        <PaymentLineScreen
          nav={nav}
          title={`How much was paid by ${methodLabels[line.method].toLowerCase()}?`}
          amount={line.amount}
          error={errors.amount}
          onAmount={(amount) => patchPayment(line.rowKey, { amount })}
          onRemove={removeLine}
        />
      );
    }
    if (kind === 'expenses-more') {
      return (
        <AddMoreScreen
          nav={nav}
          title={expenses.length > 0 ? 'Was anything else paid out?' : 'Was anything paid out?'}
          hint="Repairs or supplies, for example."
          name="expense-more"
          choices={[{ value: 'add', label: 'Yes' }]}
          doneLabel="No"
          onPick={() => {
            const rowKey = newRowKey();
            setDirty(true);
            setExpenses((rows) => [
              ...rows,
              {
                rowKey,
                category: '',
                description: '',
                amount: '',
                paymentMethod: 'CASH',
                personPaid: '',
                reference: '',
              },
            ]);
            wizard.setErrors({});
            wizard.show(`expense:${rowKey}`);
          }}
          onDone={() => void continueFromScreen(here.id)}
        />
      );
    }
    if (kind === 'expense' || kind === 'expenseamt' || kind === 'expensepay') {
      const line = expenses.find((item) => item.rowKey === key);
      if (!line) return null;
      if (kind === 'expense') {
        return (
          <ExpenseWhatScreen
            nav={nav}
            value={line.category}
            error={errors.category}
            onChange={(category) =>
              // One short answer says what it was for; it fills the details too.
              patchExpense(line.rowKey, { category, description: category })
            }
            onRemove={() => {
              setDirty(true);
              setExpenses((rows) => rows.filter((item) => item.rowKey !== line.rowKey));
              wizard.setErrors({});
              wizard.show('expenses-more');
            }}
          />
        );
      }
      if (kind === 'expenseamt') {
        return (
          <ExpenseAmountScreen
            nav={nav}
            amount={line.amount}
            error={errors.amount}
            onAmount={(amount) => patchExpense(line.rowKey, { amount })}
          />
        );
      }
      return (
        <ExpensePaidScreen
          nav={nav}
          methods={methodChoices(expensePaymentMethods)}
          value={line.paymentMethod}
          onContinue={() => void continueFromScreen(here.id)}
          onPick={(paymentMethod) => {
            // One tap: choose the way and move on. It is saved with the next answer.
            patchExpense(line.rowKey, { paymentMethod: paymentMethod as PaymentMethod });
            const next = neighbourScreen(screens, here.id, 1);
            if (next) wizard.show(next.id);
          }}
        />
      );
    }
    if (kind === 'cash') {
      return (
        <CashScreen
          nav={nav}
          value={cashCounted}
          error={errors.cash}
          onChange={(value) => {
            setDirty(true);
            setCashCounted(value);
          }}
          expected={formatMoney(liveCash.net)}
          difference={liveCash.difference === null ? null : formatMoney(liveCash.difference)}
        />
      );
    }
    if (kind === 'no-tanks') {
      return (
        <TankScreen
          nav={nav}
          title="No tanks are set up yet"
          hint="Ask your manager to set them up."
        >
          {null}
        </TankScreen>
      );
    }
    if (kind === 'tank') {
      const tank = record.tanks.find((item) => item.tankId === key);
      if (!tank) return null;
      const deliveries = record.deliveries.filter(
        (delivery) => delivery.productId === tank.productId,
      );
      return (
        <TankScreen
          nav={nav}
          title={`What does the dipstick show for ${tankName(tank, record.tanks)}?`}
          hint="Type the reading, then press Continue."
          problem={wizard.problem}
        >
          <DailyTankDips
            key={tank.tankId}
            tenantId={context.tenantId}
            stationId={context.stationId}
            timezone={operation.station.timezone}
            reconciliationId={activeReconciliationId ?? ''}
            record={record}
            editable={editable}
            // The save may finish after the screen has moved on, so it only refreshes the sheet;
            // moving to the next screen already clears the "record a dip" message.
            onChanged={reloadBehind}
            onUnsavedChange={setUnsavedDips}
            registerSave={registerDipSave}
            currentVersion={currentVersion}
            latestRecord={latestRecord}
            onSaveFailed={noteDipRefused}
            onlyTankId={tank.tankId}
          />
          {deliveries.length ? (
            <section className="tank-deliveries" aria-label="Deliveries this shift">
              <h3>Deliveries this shift</h3>
              {deliveries.map((delivery) => (
                <PumpReadout
                  key={delivery.deliveryId}
                  label={`Delivery note ${delivery.deliveryNoteNumber}`}
                  value={formatQuantity(delivery.actualQuantityLitres, tank.unit)}
                />
              ))}
            </section>
          ) : null}
          <Link
            className="text-link"
            href={`/inventory/deliveries?${new URLSearchParams({ tenantId: context.tenantId, stationId: context.stationId }).toString()}`}
          >
            Record a delivery
          </Link>
        </TankScreen>
      );
    }
    if (kind === 'explain') {
      const category = (key ?? 'SALES') as Difference;
      const required =
        category === 'SALES'
          ? requiresSalesExplanation
          : category === 'CASH'
            ? requiresCashExplanation
            : requiresStockExplanation;
      const figure =
        category === 'SALES'
          ? `Sales difference: ${formatMoney(liveSales?.difference ?? record.totals.salesVariance)}.`
          : category === 'CASH' && record.totals.cashVariance !== null
            ? `Cash difference: ${formatMoney(record.totals.cashVariance)}.`
            : '';
      return (
        <ExplainScreen
          nav={nav}
          question={EXPLAIN_QUESTION[category]}
          detail={required ? figure : 'Only needed if there is a difference.'}
          id={`explanation-${category.toLowerCase()}`}
          value={explanations[category] ?? ''}
          error={errors.explain}
          onChange={(value) => {
            setDirty(true);
            setExplanations((current) => ({ ...current, [category]: value }));
          }}
        />
      );
    }
    // The last screen.
    const firstScreen = (prefix: string) =>
      screens.find((screen) => screen.id === prefix || screen.id.startsWith(`${prefix}:`))?.id;
    const pumpScreen = firstScreen('pump') ?? 'no-pumps';
    const dippedTanks = new Set(record.dips.map((dip) => dip.tankId));
    const undippedTank = record.tanks.find((tank) => !dippedTanks.has(tank.tankId));
    const checkTargets: Record<string, string | undefined> = {
      'Closing reading entered for every pump': pumpScreen,
      'Payments added': `payname:${NAMED_PAYMENTS[0]}`,
      'Cash counted': 'cash',
      'A dip recorded for every tank': undippedTank
        ? `tank:${undippedTank.tankId}`
        : (firstScreen('tank') ?? 'no-tanks'),
      'Differences explained': firstScreen('explain'),
    };
    const describeDifference = (
      label: string,
      hint: string,
      value: string | null,
    ): SubmitFigure | null => {
      if (value === null) return null;
      const amount = Number(value);
      if (!Number.isFinite(amount) || amount === 0) {
        return { label, hint, amount: formatMoney(value), verdict: 'Matches', state: 'level' };
      }
      const size = formatMoney(value.replace(/^-/, ''));
      return amount < 0
        ? { label, hint, amount: size, verdict: 'Short', state: 'short' }
        : { label, hint, amount: size, verdict: 'Over', state: 'over' };
    };
    const submitFigures = [
      describeDifference(
        'Sales Check',
        'Pump sales vs. money recorded',
        liveSales?.difference ?? record.totals.salesVariance,
      ),
      describeDifference('Cash Difference', 'Cash counted vs. cash expected', liveCash.difference),
    ].filter((figure): figure is SubmitFigure => figure !== null);
    const plural = (count: number, one: string, many = `${one}s`) =>
      `${count} ${count === 1 ? one : many}`;
    const readingsDone = readings.filter((reading) => reading.closingReading.trim() !== '').length;
    const submitReview: SubmitReviewRow[] = [
      {
        label: 'Team',
        value: plural(record.attendants.length, 'person', 'people'),
        screenId: 'team',
      },
      {
        label: 'Pumps',
        value: `${readingsDone} of ${readings.length} closing readings`,
        screenId: pumpScreen,
      },
      {
        label: 'Payments',
        value: plural(payments.filter((item) => item.amount.trim() !== '').length, 'payment'),
        screenId: `payname:${NAMED_PAYMENTS[0]}`,
      },
      {
        label: 'Expenses',
        value: expenses.length ? plural(expenses.length, 'expense') : 'None',
        screenId: firstScreen('expense') ?? 'expenses-more',
      },
      {
        label: 'Cash counted',
        value: cashCounted.trim() !== '' ? formatMoney(cashCounted) : 'Not counted yet',
        screenId: 'cash',
      },
      {
        label: 'Tank dips',
        value: `${dippedTanks.size} of ${record.tanks.length}`,
        screenId: firstScreen('tank') ?? 'no-tanks',
      },
    ];
    return (
      <SubmitScreen
        frame={frame}
        onBack={nav.onBack}
        onEdit={(screenId) => void goScreen(screenId)}
        checklist={checklist.map((item) => ({ ...item, screenId: checkTargets[item.label] }))}
        figures={submitFigures}
        review={submitReview}
        banners={
          <>
            {state === 'RETURNED' ? (
              <p className="state state-warning" role="status">
                <strong>Returned:</strong> {record?.returnReason ?? 'Fix the figures.'}
              </p>
            ) : null}
            {/* The totals come from the server, so they settle once the last answers are saved. */}
            {savingBehind ? (
              <WizardQuiet>
                <span role="status">Saving your last answers…</span>
              </WizardQuiet>
            ) : null}
          </>
        }
        actions={
          <>
            {dirty ? (
              <Button variant="quiet" onClick={() => void saveDraft(true)} loading={busy}>
                Save now
              </Button>
            ) : null}
            <Button variant="primary" onClick={() => void submitForReview()} disabled={busy}>
              Submit for review
            </Button>
          </>
        }
      >
        {activeReconciliationId ? (
          <DocumentAttachments
            guided
            tenantId={context.tenantId}
            stationId={context.stationId}
            subjectType="RECONCILIATION"
            subjectId={activeReconciliationId}
            title="Supporting Files/Docs"
          />
        ) : null}
      </SubmitScreen>
    );
  };

  return (
    <div className="daily-operations-workspace" aria-label="Daily station operations workspace">
      <div className="entry-head profit-top">
        <p className="profit-period">
          <strong>{formatBusinessDate(record.business_date)}</strong>
          <DayShiftSwitcher
            tenantId={context.tenantId}
            stationId={context.stationId}
            businessDayId={context.businessDayId}
            currentShiftId={context.shiftId}
            unsaved={dirty}
            heading={shiftHeading(
              operation.shift.name,
              `${formatTimeInTimeZone(operation.shift.plannedStartAt, operation.station.timezone)} – ${formatTimeInTimeZone(operation.shift.plannedEndAt, operation.station.timezone)}`,
            )}
          />
        </p>
        <div className="workspace-status">
          {state === 'SUBMITTED' ? null : (
            <StatusBadge tone={dailyOperationsStatusTone(state)}>
              {dailyOperationsStatusLabel(state)}
            </StatusBadge>
          )}
          {wizardMode ? null : dirty ? (
            <span className="dirty-indicator">Unsaved changes (copy kept on this device)</span>
          ) : role === 'MANAGEMENT' ? null : (
            <span className="saved-indicator">Saved</span>
          )}
        </div>
        {wizardMode || showNext ? null : (
          <nav className="entry-steps ds-tabs" aria-label="Steps">
            {STEPS.map((label, index) => (
              <button
                key={label}
                type="button"
                aria-current={index === step ? 'step' : undefined}
                data-done={index < step || undefined}
                disabled={busy}
                onClick={() => void goToStep(index)}
              >
                {label}
              </button>
            ))}
          </nav>
        )}
      </div>

      {(error && !reviewErrorHere) || (notice && !wizardMode && !showNext) ? (
        <div className="entry-notices">
          {error && !reviewErrorHere ? (
            <ErrorState
              title={conflict ? 'Refresh required' : 'Something needs attention'}
              message={error}
              action={errorFixButton ?? <Button onClick={() => void load()}>Refresh</Button>}
              secondaryAction={
                errorFixButton ? <Button onClick={() => void load()}>Refresh</Button> : undefined
              }
            />
          ) : null}
          {notice && !wizardMode && !showNext ? (
            <div className="state state-success" role="status" aria-live="polite">
              {notice}
            </div>
          ) : null}
        </div>
      ) : null}
      {queued.length > 0 ? (
        <div className="state" role="status" aria-live="polite">
          {queued.map((save) => (
            <div key={save.id}>
              <p>
                {save.status === 'WAITING'
                  ? `${save.label}: saved on this device, waiting to be sent.`
                  : save.status === 'CONFLICT'
                    ? `${save.label}: not sent. ${save.message ?? 'The report was changed elsewhere.'} Review the report on screen, then throw these entries away or re-enter them.`
                    : `${save.label}: not accepted by the server. ${save.message ?? ''}`.trim()}
              </p>
              {save.status === 'WAITING' ? (
                <Button onClick={() => void sendQueued()} loading={sending}>
                  Send now
                </Button>
              ) : null}{' '}
              <Button
                variant="quiet"
                onClick={() => {
                  discardQueued(outboxKey, save.id);
                  refreshQueued();
                }}
              >
                Throw them away
              </Button>
            </div>
          ))}
        </div>
      ) : null}
      {restorable && editable ? (
        <div className="state" role="status" aria-live="polite">
          <p>
            You have entries from{' '}
            {formatDateTimeInTimeZone(new Date(restorable.savedAt), operation.station.timezone)}{' '}
            that were never saved to the server. They are only on this device.
          </p>
          <Button onClick={restoreLocalDraft}>Bring them back</Button>{' '}
          <Button variant="quiet" onClick={discardLocalDraft}>
            Throw them away
          </Button>
        </div>
      ) : null}

      {showNext && operation ? (
        <SubmittedNextSteps
          tenantId={context.tenantId}
          stationId={context.stationId}
          businessDayId={context.businessDayId}
          shiftId={context.shiftId}
          what={`${operation.shift.name ?? 'This shift'}, ${formatBusinessDate(record.business_date)}`}
          onReview={() => setJustSubmitted(false)}
        />
      ) : null}
      <div
        className="entry-card-wrap"
        hidden={showNext}
        data-wizard={wizardMode || undefined}
        data-actions={wizardMode ? 0 : (step > 0 ? 1 : 0) + (step < STEPS.length - 1 ? 1 : 0)}
        data-link={
          state === 'SUBMITTED' && step === STEPS.length - 1 && !mayApprove ? '' : undefined
        }
      >
        <div className="entry-body card panel profit-panel">
          {wizardMode ? null : (
            <div className="entry-rail">
              <aside className="entry-side" aria-labelledby="entry-side-title">
                <span className="heading-with-tip">
                  <h2 id="entry-side-title" className="profit-title">
                    This shift
                  </h2>
                  <InfoTip>Totals so far. They update as you type.</InfoTip>
                </span>
                <dl className="profit-rows" aria-label="Totals so far">
                  <div className="profit-row">
                    <dt>Expected sales</dt>
                    <dd>{formatMoney(liveSales?.expected ?? record.totals.expectedSales)}</dd>
                  </div>
                  <div className="profit-row">
                    <dt>Accounted for</dt>
                    <dd>{formatMoney(liveSales?.accounted ?? record.totals.accountedSales)}</dd>
                  </div>
                  <div
                    className="profit-row"
                    data-strong
                    data-tone={
                      isZero(liveSales?.difference ?? record.totals.salesVariance)
                        ? undefined
                        : 'warning'
                    }
                  >
                    <dt>Sales difference</dt>
                    <dd>{formatMoney(liveSales?.difference ?? record.totals.salesVariance)}</dd>
                  </div>
                  {record.totals.cashVariance !== null ? (
                    <div
                      className="profit-row"
                      data-strong
                      data-tone={isZero(record.totals.cashVariance) ? undefined : 'warning'}
                    >
                      <dt>Cash difference</dt>
                      <dd>{formatMoney(record.totals.cashVariance)}</dd>
                    </div>
                  ) : null}
                </dl>
              </aside>
            </div>
          )}

          <div className="entry-flow">
            {wizardMode ? figureScreen() : null}
            {!wizardMode ? (
              <>
                {step === 0 && record.submitter ? (
                  <div className="submitted-by">
                    <span className="submitted-by-avatar" aria-hidden="true">
                      {initialsOf(record.submitter.name)}
                    </span>
                    <p className="submitted-by-name">
                      <span>Submitted by</span> <strong>{record.submitter.name}</strong>
                    </p>
                    {record.submitter.submittedAt ? (
                      <p className="submitted-by-when">
                        {formatDateTimeInTimeZone(
                          new Date(record.submitter.submittedAt),
                          operation.station.timezone,
                        )}
                      </p>
                    ) : null}
                  </div>
                ) : null}
                {step === 0 ? (
                  <Card
                    as="section"
                    className="panel profit-panel cash-panel"
                    id="operations-shift"
                    aria-labelledby="operations-shift-title"
                  >
                    <SectionHeading
                      asTip={role === 'MANAGEMENT'}
                      title="Attendants"
                      headingId="operations-shift-title"
                      detail={
                        role === 'MANAGEMENT'
                          ? 'The people recorded on this shift.'
                          : 'Tick everyone who worked this shift.'
                      }
                    />
                    <fieldset className="attendant-fieldset" disabled={!editable}>
                      <legend className="sr-only">Attendants</legend>
                      {operation.attendants.length === 0 ? (
                        <p className="panel-detail">No attendants recorded</p>
                      ) : (
                        <div className="attendant-group">
                          {visitingAttendants.length > 0 ? (
                            <p className="attendant-group-label">This station</p>
                          ) : null}
                          <div className="choice-grid">
                            {operation.attendants.map((attendant) => (
                              <label className="choice-card" key={attendant.id}>
                                <input
                                  type="checkbox"
                                  checked={attendantIds.includes(attendant.id)}
                                  onChange={(event) => {
                                    setDirty(true);
                                    setAttendantIds((current) =>
                                      event.target.checked
                                        ? [...current, attendant.id]
                                        : current.filter((id) => id !== attendant.id),
                                    );
                                  }}
                                />
                                <span>
                                  <strong>{attendant.name}</strong>
                                </span>
                              </label>
                            ))}
                          </div>
                        </div>
                      )}
                      {visitingAttendants.length > 0 ? (
                        <div className="attendant-group">
                          <p className="attendant-group-label">Covering from another station</p>
                          <div className="choice-grid">
                            {visitingAttendants.map((attendant) => (
                              <label className="choice-card" key={attendant.id}>
                                <input
                                  type="checkbox"
                                  checked={attendantIds.includes(attendant.id)}
                                  onChange={(event) => {
                                    setDirty(true);
                                    setAttendantIds((current) =>
                                      event.target.checked
                                        ? [...current, attendant.id]
                                        : current.filter((id) => id !== attendant.id),
                                    );
                                  }}
                                />
                                <span>
                                  <strong>{attendant.name}</strong>
                                  <span className="metric-meta">
                                    {' '}
                                    Usually at {attendant.stationName}
                                  </span>
                                </span>
                              </label>
                            ))}
                          </div>
                        </div>
                      ) : null}
                    </fieldset>
                  </Card>
                ) : null}

                {step === 1 ? (
                  <Card
                    as="section"
                    className="panel profit-panel cash-panel"
                    id="operations-meters"
                    aria-labelledby="operations-meters-title"
                  >
                    <SectionHeading
                      asTip={role === 'MANAGEMENT'}
                      title="Pump readings"
                      headingId="operations-meters-title"
                      detail="Enter the closing reading for every pump. The opening readings were recorded when the shift opened."
                      action={
                        editable && record?.canCorrectOpening && !correctingOpening ? (
                          <Button variant="secondary" onClick={() => setCorrectingOpening(true)}>
                            Correction
                          </Button>
                        ) : null
                      }
                    />
                    {readings.length === 0 ? (
                      <EmptyState
                        title="No pumps set up yet"
                        message="Your manager needs to set up the pumps for this station before readings can be entered."
                      />
                    ) : (
                      <div className="meter-list">
                        {editable && record?.canCorrectOpening ? (
                          correctingOpening ? (
                            <div className="form-grid">
                              <Field
                                id="opening-correction-reason"
                                label="Why is the opening being corrected?"
                                hint="Kept in the audit trail with your name and the old reading."
                                required
                              >
                                <input
                                  id="opening-correction-reason"
                                  value={correctionReason}
                                  onChange={(event) => setCorrectionReason(event.target.value)}
                                />
                              </Field>
                              <Button
                                variant="secondary"
                                onClick={() => {
                                  setCorrectingOpening(false);
                                  setCorrectionReason('');
                                  setReadings(record.readings.map(readingFromRecord));
                                }}
                              >
                                Cancel correction
                              </Button>
                            </div>
                          ) : null
                        ) : null}
                        {[...readings]
                          .sort((a, b) => {
                            const key = (id: string) => {
                              const item = operation.availableReadings.find(
                                (r) => r.nozzleId === id,
                              );
                              return item ? `${item.pumpNumber}.${item.nozzleNumber}` : '';
                            };
                            return key(a.nozzleId).localeCompare(key(b.nozzleId), undefined, {
                              numeric: true,
                            });
                          })
                          .map((reading, index) => {
                            const contextReading = operation.availableReadings.find(
                              (item) => item.nozzleId === reading.nozzleId,
                            );
                            const liveLitres = liveLitresSold(
                              reading.openingReading,
                              reading.closingReading,
                            );
                            const belowOpening = liveLitres?.startsWith('-') ?? false;
                            const litresShown = belowOpening
                              ? null
                              : (liveLitres ?? reading.litresSold);
                            const liveValue = belowOpening
                              ? null
                              : liveSalesValue(litresShown, reading.unitPrice);
                            const valueShown = liveValue ?? reading.salesValue;
                            const fuelUnit = record.tanks.find(
                              (tank) => tank.productId === reading.productId,
                            )?.unit;
                            const unitText = quantityUnitShort(fuelUnit);
                            const soldText = litresShown
                              ? formatQuantity(litresShown, fuelUnit)
                              : null;
                            const sold = soldText?.endsWith(` ${unitText}`)
                              ? { value: soldText.slice(0, -(unitText.length + 1)), unit: unitText }
                              : { value: soldText ?? '—', unit: undefined };
                            return (
                              <article className="pump-row" key={reading.rowKey}>
                                <div className="pump-row-head">
                                  <div>
                                    <h3>
                                      {contextReading?.productName ??
                                        reading.label ??
                                        reading.nozzleId}
                                    </h3>
                                    <p className="pump-row-meta">
                                      {contextReading
                                        ? `Pump ${contextReading.pumpNumber} · Nozzle ${contextReading.nozzleNumber}`
                                        : `Nozzle ${index + 1}`}
                                    </p>
                                  </div>
                                </div>
                                <div className="pump-row-readings">
                                  {correctingOpening ? (
                                    <NumericInput
                                      id={`opening-${reading.rowKey}`}
                                      label="Opening"
                                      value={reading.openingReading}
                                      onChange={(event) => {
                                        setDirty(true);
                                        setReadings((current) =>
                                          current.map((item) =>
                                            item.rowKey === reading.rowKey
                                              ? {
                                                  ...item,
                                                  openingReading: event.target.value,
                                                  // A pump that sold nothing keeps closing level with its opening.
                                                  closingReading:
                                                    Number(item.closingReading) ===
                                                    Number(item.openingReading)
                                                      ? event.target.value
                                                      : item.closingReading,
                                                }
                                              : item,
                                          ),
                                        );
                                      }}
                                      unit={unitText}
                                    />
                                  ) : (
                                    <PumpReadout
                                      label="Opening"
                                      value={formatDecimal(reading.openingReading)}
                                      unit={unitText}
                                    />
                                  )}
                                  {editable ? (
                                    <NumericInput
                                      id={`closing-${reading.rowKey}`}
                                      label="Closing"
                                      value={
                                        !closingTouched.has(reading.rowKey) &&
                                        reading.closingReading.trim() !== '' &&
                                        Number(reading.closingReading) ===
                                          Number(reading.openingReading)
                                          ? ''
                                          : reading.closingReading
                                      }
                                      onChange={(event) => {
                                        setDirty(true);
                                        setClosingTouched((current) =>
                                          new Set(current).add(reading.rowKey),
                                        );
                                        setReadings((current) =>
                                          current.map((item) =>
                                            item.rowKey === reading.rowKey
                                              ? { ...item, closingReading: event.target.value }
                                              : item,
                                          ),
                                        );
                                      }}
                                      unit={unitText}
                                    />
                                  ) : (
                                    <PumpReadout
                                      label="Closing"
                                      value={formatDecimal(reading.closingReading)}
                                      unit={unitText}
                                    />
                                  )}
                                  <PumpReadout
                                    label={
                                      fuelUnit === 'KILOGRAMS' ? 'Kilograms sold' : 'Litres sold'
                                    }
                                    value={sold.value}
                                    unit={sold.unit}
                                    result
                                  />
                                  <PumpReadout
                                    label="Price / litre"
                                    value={reading.unitPrice ? formatMoney(reading.unitPrice) : '—'}
                                  />
                                  <PumpReadout
                                    label="Sales value"
                                    value={valueShown ? formatMoney(valueShown) : '—'}
                                    result
                                  />
                                </div>
                                {belowOpening ? (
                                  <p className="field-error" role="alert">
                                    The closing reading is lower than the opening reading. Check
                                    both numbers.
                                  </p>
                                ) : null}
                                {!reading.sellingPriceId ? (
                                  <p className="field-error" role="alert">
                                    No selling price was in force for this fuel on this day. Ask
                                    your manager before continuing.
                                  </p>
                                ) : null}
                              </article>
                            );
                          })}
                      </div>
                    )}
                  </Card>
                ) : null}

                {step === 2 ? (
                  <Card
                    as="section"
                    className="panel profit-panel cash-panel"
                    id="operations-evidence"
                    aria-labelledby="operations-evidence-title"
                  >
                    <SectionHeading
                      asTip={role === 'MANAGEMENT'}
                      title="How customers paid"
                      headingId="operations-evidence-title"
                      detail="Add a line for each way customers paid this shift. The total should match the expected sales."
                    />
                    <div className="entry-list">
                      {payments.map((payment, index) => (
                        <div className="entry-row" key={payment.rowKey}>
                          <Field
                            id={`payment-method-${payment.rowKey}`}
                            label={`Paid by (line ${index + 1})`}
                          >
                            <select
                              id={`payment-method-${payment.rowKey}`}
                              value={payment.method}
                              disabled={!editable}
                              onChange={(event) => {
                                setDirty(true);
                                setPayments((current) =>
                                  current.map((item) =>
                                    item.rowKey === payment.rowKey
                                      ? {
                                          ...item,
                                          method: event.target.value as PaymentMethod,
                                          customerAccountId: '',
                                        }
                                      : item,
                                  ),
                                );
                              }}
                            >
                              {paymentMethods.map((method) => (
                                <option key={method} value={method}>
                                  {methodLabels[method]}
                                </option>
                              ))}
                            </select>
                          </Field>
                          {ACCOUNT_TYPE_FOR_METHOD[payment.method] ? (
                            <Field
                              id={`payment-customer-${payment.rowKey}`}
                              label="Customer"
                              hint={
                                payment.method === 'CUSTOMER_CREDIT'
                                  ? 'Who is buying on credit.'
                                  : 'Whose prepaid balance pays for this.'
                              }
                              required
                            >
                              <select
                                id={`payment-customer-${payment.rowKey}`}
                                value={payment.customerAccountId}
                                disabled={!editable}
                                onChange={(event) => {
                                  setDirty(true);
                                  setPayments((current) =>
                                    current.map((item) =>
                                      item.rowKey === payment.rowKey
                                        ? { ...item, customerAccountId: event.target.value }
                                        : item,
                                    ),
                                  );
                                }}
                              >
                                <option value="">Choose the customer</option>
                                {(record?.customerAccounts ?? [])
                                  .filter(
                                    (account) =>
                                      account.accountType ===
                                      ACCOUNT_TYPE_FOR_METHOD[payment.method],
                                  )
                                  .map((account) => (
                                    <option key={account.id} value={account.id}>
                                      {account.name} · {formatMoney(account.available)} available
                                    </option>
                                  ))}
                              </select>
                            </Field>
                          ) : null}
                          {payment.method === 'STAFF_OR_MANAGEMENT_FUEL' ? (
                            <Field
                              id={`payment-beneficiary-${payment.rowKey}`}
                              label="Who received the fuel"
                              hint="Name of the staff member or manager."
                              required
                            >
                              <input
                                id={`payment-beneficiary-${payment.rowKey}`}
                                value={payment.beneficiaryName}
                                maxLength={160}
                                disabled={!editable}
                                onChange={(event) => {
                                  setDirty(true);
                                  setPayments((current) =>
                                    current.map((item) =>
                                      item.rowKey === payment.rowKey
                                        ? { ...item, beneficiaryName: event.target.value }
                                        : item,
                                    ),
                                  );
                                }}
                              />
                            </Field>
                          ) : null}
                          <NumericInput
                            id={`payment-amount-${payment.rowKey}`}
                            label="Amount"
                            value={payment.amount}
                            onChange={(event) => {
                              setDirty(true);
                              setPayments((current) =>
                                current.map((item) =>
                                  item.rowKey === payment.rowKey
                                    ? { ...item, amount: event.target.value }
                                    : item,
                                ),
                              );
                            }}
                            unit="USD"
                            disabled={!editable}
                          />
                          <Field
                            id={`payment-reference-${payment.rowKey}`}
                            label="Reference or note"
                            optional
                          >
                            <input
                              id={`payment-reference-${payment.rowKey}`}
                              value={payment.reference}
                              disabled={!editable}
                              onChange={(event) => {
                                setDirty(true);
                                setPayments((current) =>
                                  current.map((item) =>
                                    item.rowKey === payment.rowKey
                                      ? { ...item, reference: event.target.value }
                                      : item,
                                  ),
                                );
                              }}
                            />
                          </Field>
                          {editable ? (
                            <Button
                              variant="quiet"
                              aria-label={`Remove payment line ${index + 1}`}
                              onClick={() => {
                                setDirty(true);
                                setPayments((current) =>
                                  current.filter((item) => item.rowKey !== payment.rowKey),
                                );
                              }}
                            >
                              Remove
                            </Button>
                          ) : null}
                        </div>
                      ))}
                    </div>
                    {editable ? (
                      <div className="quick-add" role="group" aria-label="Add a payment line">
                        {quickPayments.map((method) => (
                          <Button
                            key={method}
                            variant="secondary"
                            onClick={() => {
                              setDirty(true);
                              setPayments((current) => [
                                ...current,
                                {
                                  rowKey: newRowKey(),
                                  method,
                                  amount: '',
                                  reference: '',
                                  note: '',
                                  customerAccountId: '',
                                  beneficiaryName: '',
                                },
                              ]);
                            }}
                          >
                            + {methodLabels[method]}
                          </Button>
                        ))}
                        <Button
                          variant="quiet"
                          onClick={() => {
                            setDirty(true);
                            setPayments((current) => [
                              ...current,
                              {
                                rowKey: newRowKey(),
                                method: 'OTHER_APPROVED',
                                amount: '',
                                reference: '',
                                note: '',
                                customerAccountId: '',
                                beneficiaryName: '',
                              },
                            ]);
                          }}
                        >
                          + Other
                        </Button>
                      </div>
                    ) : null}
                    {payments.length > 0 ? (
                      <p className="entry-sum">
                        Entered so far
                        <strong>
                          {formatMoney(sumDecimals(payments.map((item) => item.amount || '0')))}
                        </strong>
                      </p>
                    ) : null}
                  </Card>
                ) : null}

                {step === 3 ? (
                  <Card
                    as="section"
                    className="panel profit-panel cash-panel"
                    id="operations-expenses"
                    aria-labelledby="operations-expenses-title"
                  >
                    <SectionHeading
                      asTip={role === 'MANAGEMENT'}
                      title="Expenses"
                      headingId="operations-expenses-title"
                      detail="Add anything paid out during the shift. Skip this step if there were none."
                    />
                    {expenses.map((expense, index) => (
                      <div className="entry-row expense-row" key={expense.rowKey}>
                        <Field
                          id={`expense-category-${expense.rowKey}`}
                          label={`What for (expense ${index + 1})`}
                          required
                        >
                          <input
                            id={`expense-category-${expense.rowKey}`}
                            value={expense.category}
                            disabled={!editable}
                            onChange={(event) => {
                              setDirty(true);
                              setExpenses((current) =>
                                current.map((item) =>
                                  item.rowKey === expense.rowKey
                                    ? { ...item, category: event.target.value }
                                    : item,
                                ),
                              );
                            }}
                          />
                        </Field>
                        <Field
                          id={`expense-description-${expense.rowKey}`}
                          label="Details"
                          required
                        >
                          <input
                            id={`expense-description-${expense.rowKey}`}
                            value={expense.description}
                            disabled={!editable}
                            onChange={(event) => {
                              setDirty(true);
                              setExpenses((current) =>
                                current.map((item) =>
                                  item.rowKey === expense.rowKey
                                    ? { ...item, description: event.target.value }
                                    : item,
                                ),
                              );
                            }}
                          />
                        </Field>
                        <NumericInput
                          id={`expense-amount-${expense.rowKey}`}
                          label="Amount"
                          value={expense.amount}
                          onChange={(event) => {
                            setDirty(true);
                            setExpenses((current) =>
                              current.map((item) =>
                                item.rowKey === expense.rowKey
                                  ? { ...item, amount: event.target.value }
                                  : item,
                              ),
                            );
                          }}
                          unit="USD"
                          disabled={!editable}
                        />
                        <Field id={`expense-payment-${expense.rowKey}`} label="Paid with">
                          <select
                            id={`expense-payment-${expense.rowKey}`}
                            value={expense.paymentMethod}
                            disabled={!editable}
                            onChange={(event) => {
                              setDirty(true);
                              setExpenses((current) =>
                                current.map((item) =>
                                  item.rowKey === expense.rowKey
                                    ? {
                                        ...item,
                                        paymentMethod: event.target.value as PaymentMethod,
                                      }
                                    : item,
                                ),
                              );
                            }}
                          >
                            {expensePaymentMethods.map((method) => (
                              <option key={method} value={method}>
                                {methodLabels[method]}
                              </option>
                            ))}
                          </select>
                        </Field>
                        {editable ? (
                          <Button
                            variant="quiet"
                            aria-label={`Remove expense ${index + 1}`}
                            onClick={() => {
                              setDirty(true);
                              setExpenses((current) =>
                                current.filter((item) => item.rowKey !== expense.rowKey),
                              );
                            }}
                          >
                            Remove
                          </Button>
                        ) : null}
                      </div>
                    ))}
                    {role === 'MANAGEMENT' ? null : (
                      <Button
                        variant="secondary"
                        disabled={!editable}
                        onClick={() => {
                          setDirty(true);
                          setExpenses((current) => [
                            ...current,
                            {
                              rowKey: newRowKey(),
                              category: '',
                              description: '',
                              amount: '',
                              paymentMethod: 'CASH',
                              personPaid: '',
                              reference: '',
                            },
                          ]);
                        }}
                      >
                        Add an expense
                      </Button>
                    )}
                    {expenses.length > 0 ? (
                      <p className="entry-sum">
                        Entered so far
                        <strong>
                          {formatMoney(sumDecimals(expenses.map((item) => item.amount || '0')))}
                        </strong>
                      </p>
                    ) : null}
                  </Card>
                ) : null}

                {step === 4 ? (
                  <Card
                    as="section"
                    className="panel profit-panel cash-panel"
                    id="operations-cash"
                    aria-labelledby="operations-cash-title"
                  >
                    <SectionHeading
                      asTip={role === 'MANAGEMENT'}
                      title="Count the cash"
                      headingId="operations-cash-title"
                      detail="Count the cash you are holding and enter the total."
                    />
                    <div className="cash-declaration-grid">
                      <NumericInput
                        id="cash-counted"
                        label="Cash counted"
                        hint="The figures beside it update as you type."
                        value={cashCounted}
                        onChange={(event) => {
                          setDirty(true);
                          setCashCounted(event.target.value);
                        }}
                        unit="USD"
                        disabled={!editable}
                      />
                      <dl className="operational-summary compact-summary">
                        <div>
                          <dt>Cash we expected</dt>
                          <dd className="numeric">{formatMoney(liveCash.expected)}</dd>
                        </div>
                        <div>
                          <dt>Paid out in cash</dt>
                          <dd className="numeric">{formatMoney(liveCash.paidOut)}</dd>
                        </div>
                        <div>
                          <dt>Expected after payouts</dt>
                          <dd className="numeric">{formatMoney(liveCash.net)}</dd>
                        </div>
                        <div>
                          <dt>Cash difference</dt>
                          <dd className="numeric">
                            {liveCash.difference === null
                              ? 'Enter the cash counted'
                              : formatMoney(liveCash.difference)}
                          </dd>
                        </div>
                      </dl>
                    </div>
                    <p className="semantic-note">
                      Counting the cash here does not bank it. Collection and banking are recorded
                      under Cash.
                    </p>
                  </Card>
                ) : null}

                {step === 5 ? (
                  <Card
                    as="section"
                    className="panel profit-panel cash-panel"
                    id="operations-inventory"
                    aria-labelledby="operations-inventory-title"
                  >
                    <SectionHeading
                      asTip={role === 'MANAGEMENT'}
                      title="Tank dips and deliveries"
                      headingId="operations-inventory-title"
                      action={
                        <Link
                          className="button button-secondary"
                          href={`/inventory/deliveries?${new URLSearchParams({ tenantId: context.tenantId, stationId: context.stationId }).toString()}`}
                        >
                          Record a delivery
                        </Link>
                      }
                    />
                    <DailyTankDips
                      tenantId={context.tenantId}
                      stationId={context.stationId}
                      timezone={operation.station.timezone}
                      reconciliationId={activeReconciliationId ?? ''}
                      record={record}
                      editable={editable}
                      onChanged={reloadQuietly}
                      onUnsavedChange={setUnsavedDips}
                    />
                    {record.deliveries.length ? (
                      <section className="tank-deliveries" aria-label="Deliveries this shift">
                        <h3>Deliveries this shift</h3>
                        {record.deliveries.map((delivery) => (
                          <PumpReadout
                            key={delivery.deliveryId}
                            label={`Delivery note ${delivery.deliveryNoteNumber}`}
                            value={formatQuantity(
                              delivery.actualQuantityLitres,
                              record.tanks.find((tank) => tank.productId === delivery.productId)
                                ?.unit,
                            )}
                          />
                        ))}
                      </section>
                    ) : null}
                  </Card>
                ) : null}

                {step === 6 ? (
                  <Card
                    as="section"
                    className="panel profit-panel cash-panel"
                    id="operations-review"
                    aria-labelledby="operations-review-title"
                  >
                    <SectionHeading
                      asTip={role === 'MANAGEMENT'}
                      title="Explain any differences, then submit"
                      headingId="operations-review-title"
                    />
                    <ul className="entry-checklist" aria-label="Before you submit">
                      {checklist.map((item) => (
                        <li key={item.label} data-ok={item.ok || undefined}>
                          <span aria-hidden="true">{item.ok ? '✓' : '!'}</span>
                          {item.label}
                        </li>
                      ))}
                    </ul>
                    <div className="explanation-grid">
                      {(['SALES', 'CASH', 'STOCK'] as const).map((category) => {
                        const required =
                          category === 'SALES'
                            ? requiresSalesExplanation
                            : category === 'CASH'
                              ? requiresCashExplanation
                              : requiresStockExplanation;
                        if (!required && !(explanations[category] ?? '').trim()) return null;
                        return (
                          <Field
                            key={category}
                            id={`explanation-${category.toLowerCase()}`}
                            label={`Why is ${category === 'SALES' ? 'the sales' : category === 'CASH' ? 'the cash' : 'the stock'} different?`}
                            hint={explanationHint(
                              explanationStatus(required, explanations[category]),
                            )}
                          >
                            <textarea
                              id={`explanation-${category.toLowerCase()}`}
                              rows={3}
                              value={explanations[category] ?? ''}
                              disabled={!editable}
                              onChange={(event) => {
                                setDirty(true);
                                setExplanations((current) => ({
                                  ...current,
                                  [category]: event.target.value,
                                }));
                              }}
                            />
                          </Field>
                        );
                      })}
                    </div>
                    {record && activeReconciliationId ? (
                      <DocumentAttachments
                        tenantId={context.tenantId}
                        stationId={context.stationId}
                        subjectType="RECONCILIATION"
                        subjectId={activeReconciliationId}
                        title="Supporting Files/Docs"
                      />
                    ) : null}
                    {state === 'APPROVED' ? (
                      <p className="state state-success" role="status">
                        <strong>Approved:</strong> Canonical sale evidence has been posted by the
                        production approval command. Corrections use a named new revision workflow.
                      </p>
                    ) : null}
                    {state === 'LOCKED' ? (
                      <p className="state state-success" role="status">
                        <strong>Locked:</strong> This record is locked. Corrections use a named new
                        revision workflow.
                      </p>
                    ) : null}
                    {state === 'RETURNED' ? (
                      <p className="state state-warning" role="status">
                        <strong>Returned:</strong>{' '}
                        {record?.returnReason ? `“${record.returnReason}” ` : null}
                        Fix the figures and save before you submit again.
                      </p>
                    ) : null}
                    {inReview && record?.unvaluedFuels?.length ? (
                      <div className="state state-warning" role="status">
                        <p>
                          <strong>Fuel cost missing:</strong> We do not know what the{' '}
                          {record.unvaluedFuels.join(' and ')} cost. Enter it, save, and you will
                          come straight back here to approve this day.
                        </p>
                        <div className="button-row">
                          {(record.unvaluedStreams ?? []).map((stream) => (
                            <Button
                              key={`${stream.tankId}-${stream.productId}`}
                              variant="secondary"
                              onClick={() => {
                                const params = new URLSearchParams({
                                  tenantId: context.tenantId,
                                  stationId: context.stationId,
                                  returnTo: `${window.location.pathname}${window.location.search}`,
                                });
                                const target = new URL(
                                  `/inventory/valuation/streams/${stream.tankId}/${stream.productId}?${params}`,
                                  window.location.origin,
                                );
                                window.location.assign(target.toString());
                              }}
                            >
                              Enter {stream.name} cost
                            </Button>
                          ))}
                        </div>
                      </div>
                    ) : null}
                    {approvalWaitsForSomeoneElse ? (
                      <p className="state state-warning" role="status">
                        <strong>Waiting for someone else:</strong> You submitted these figures, so
                        another person who can approve must approve them.
                      </p>
                    ) : null}
                    {inReview && !mayApprove && !mayReturn && !approvalWaitsForSomeoneElse ? (
                      <p className="state" role="status">
                        These figures are waiting for the owner or an administrator to review.
                      </p>
                    ) : null}
                    {inReview ? (
                      requiresApproverNote ? (
                        <Field
                          id="management-approval-note"
                          label="Approver note for red variance"
                          hint="Record why this red variance is accepted or what follow-up is required."
                          required
                        >
                          <textarea
                            id="management-approval-note"
                            rows={3}
                            value={approvalNote}
                            onChange={(event) => setApprovalNote(event.target.value)}
                          />
                        </Field>
                      ) : null
                    ) : null}
                    {mayReturn && returning ? (
                      <Field
                        id="management-return-reason"
                        label="Return reason"
                        hint="Required when sending this reconciliation back for correction."
                        required
                      >
                        <textarea
                          id="management-return-reason"
                          rows={3}
                          autoFocus
                          value={returnReason}
                          onChange={(event) => setReturnReason(event.target.value)}
                        />
                      </Field>
                    ) : null}
                    {reviewErrorHere ? (
                      <div className="state state-error" role="alert" id="review-error">
                        <p>{error}</p>
                        <div className="form-actions">
                          {errorFixButton}
                          <Button variant="secondary" onClick={() => setError(undefined)}>
                            Dismiss
                          </Button>
                        </div>
                      </div>
                    ) : null}
                    <div className="form-actions">
                      <Button
                        variant="secondary"
                        onClick={() => void saveDraft(true)}
                        disabled={!editable || !dirty}
                        loading={busy}
                      >
                        Save now
                      </Button>
                      {role === 'SUPERVISOR' && editable ? (
                        <Button
                          variant="primary"
                          onClick={() => void submitForReview()}
                          disabled={busy}
                        >
                          Submit for review
                        </Button>
                      ) : null}
                      {mayReturn || mayApprove ? (
                        <>
                          {mayReturn && !returning ? (
                            <Button
                              variant="danger"
                              onClick={() => setReturning(true)}
                              disabled={busy}
                            >
                              Return for correction
                            </Button>
                          ) : null}
                          {mayReturn && returning ? (
                            <>
                              <Button
                                variant="danger"
                                onClick={() => {
                                  const reason = returnReason.trim();
                                  if (!reason) {
                                    setError('Enter a return reason before sending this back.');
                                    return;
                                  }
                                  void transition('ReturnProductionReconciliation', { reason });
                                }}
                                disabled={busy || !returnReason.trim()}
                              >
                                Send back for correction
                              </Button>
                              <Button
                                variant="secondary"
                                onClick={() => {
                                  setReturning(false);
                                  setReturnReason('');
                                }}
                                disabled={busy}
                              >
                                Cancel
                              </Button>
                            </>
                          ) : null}
                          {mayApprove && !returning ? (
                            <Button
                              variant="primary"
                              onClick={() =>
                                void transition('ApproveProductionReconciliation', {
                                  approvalNote: approvalNote.trim() || undefined,
                                })
                              }
                              disabled={busy || (requiresApproverNote && !approvalNote.trim())}
                            >
                              Approve reconciliation
                            </Button>
                          ) : null}
                        </>
                      ) : null}
                      {role === 'MANAGEMENT' && record && nextReportStep(record) ? (
                        <Button
                          variant="primary"
                          onClick={() => void settleReportNow()}
                          disabled={busy}
                        >
                          Post and lock this report
                        </Button>
                      ) : null}
                    </div>
                  </Card>
                ) : null}
              </>
            ) : null}
            <StepUpDialog
              open={settleStepUp}
              tenantId={context.tenantId}
              description="Posting and locking this report needs a fresh identity check. Nothing changes until you confirm."
              confirmLabel="Confirm and continue"
              onCancel={() => setSettleStepUp(false)}
              onVerified={() => {
                setSettleStepUp(false);
                void settleReportNow();
              }}
            />
            <StepUpDialog
              open={stepUpRetry !== null}
              tenantId={context.tenantId}
              description="Approving this reconciliation needs a fresh identity check. Nothing is posted until you confirm."
              confirmLabel="Confirm and approve"
              onCancel={() => setStepUpRetry(null)}
              onVerified={() => {
                const retry = stepUpRetry;
                setStepUpRetry(null);
                if (retry) {
                  void transition(
                    'ApproveProductionReconciliation',
                    retry.values,
                    retry.savedVersion,
                    true,
                  );
                }
              }}
            />
          </div>
        </div>
        {/* Back and Next sit outside the card, in the gap cut from its bottom-right corner. */}
        {wizardMode ? null : (
          <footer className="entry-footer">
            {step > 0 && !(state === 'SUBMITTED' && step === STEPS.length - 1 && !mayApprove) ? (
              <Button variant="secondary" onClick={() => void goToStep(step - 1)} disabled={busy}>
                Back
              </Button>
            ) : null}
            {step < STEPS.length - 1 ? (
              <Button variant="primary" onClick={() => void goToStep(step + 1)} loading={busy}>
                Next
              </Button>
            ) : null}
            {state === 'SUBMITTED' && step === STEPS.length - 1 && !mayApprove ? (
              <Link
                className="button button-primary"
                href={`/operations/reconciliations?${new URLSearchParams({ tenantId: context.tenantId, stationId: context.stationId }).toString()}`}
              >
                Reconciliations
              </Link>
            ) : null}
          </footer>
        )}
      </div>
    </div>
  );
}

export function DailyOperationsContextRequired() {
  return (
    <>
      <div className="page-header">
        <div>
          <p className="lede">Choose a station to begin.</p>
        </div>
      </div>
      <Card as="section" className="panel" aria-labelledby="operations-context-title">
        <SectionHeading
          title="Choose a station"
          headingId="operations-context-title"
          detail="Use the station selector above to choose a station, business date and shift."
        />
        <p>The daily workspace will load once the selected work context is ready.</p>
      </Card>
    </>
  );
}
