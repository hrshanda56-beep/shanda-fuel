'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

import {
  AccessDeniedState,
  Button,
  ErrorState,
  Field,
  LoadingState,
  NumericInput,
} from '@/design-system/primitives';
import {
  WizardActions,
  WizardCard,
  WizardNotice,
  WizardStep,
  WizardSummary,
  WizardSummaryRow,
  useWizard,
} from '@/design-system/wizard';
import { formatUnitPriceText } from '@/design-system/formatters';
import { useLocationSearch } from '@/design-system/location-search';
import { stationLocalToInstant } from '@/platform/domain/business-time';
import { friendlySetupError } from '@/modules/setup/guided-setup';
import { StepUpDialog } from '@/modules/setup/ui/step-up-dialog';

import {
  checkCutoverReading,
  checkNewPrice,
  nextPriceChangeStep,
  priceFlowAction,
  priceFlowScreen,
  priceFlowSequence,
  quickSteps,
  readingsBlocker,
  whoCanHelp,
  type PriceChangeData,
  type PriceChangeProduct,
  type PriceFlowScreen,
  type QuickStep,
} from '../price-change-state';
import { readReturnPath, returnLabel } from '../price-readings';
import styles from './price-change.module.css';

type Scope = { tenantId: string; stationId: string };
type Load =
  | { status: 'loading' }
  | { status: 'forbidden' }
  | { status: 'error' }
  | { status: 'ready'; data: PriceChangeData };
type Outcome = { kind: 'success' | 'error'; message: string };
type Gate = (run: () => Promise<void>) => void;

const STEP_UP_REUSE_MS = 5 * 60_000;

/** Date and time in the station's own timezone, never the viewer's. */
function stationDateTime(value: string, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('en-GB', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone,
    }).format(new Date(value));
  } catch {
    return '—';
  }
}

const COMMAND_OF: Record<Exclude<QuickStep, 'DRAFT'>, string> = {
  REQUEST: 'RequestPriceChange',
  APPROVE: 'ApprovePriceChange',
  PREPARE: 'PreparePriceActivation',
};

/**
 * Switching a fuel to a new price. The person types the price once; the screen then takes the price
 * through every step they are allowed to do, asks for the pump meter readings, and switches it on.
 */
export function PriceChangeWorkspace({
  tenantId,
  stationId,
  initialData,
}: Scope & { initialData?: PriceChangeData }) {
  const [load, setLoad] = useState<Load>(
    initialData ? { status: 'ready', data: initialData } : { status: 'loading' },
  );
  const [pending, setPending] = useState<(() => Promise<void>) | null>(null);
  const confirmedUntil = useRef(0);
  // The fuel whose price is being worked on. Null shows the list; undefined means not chosen yet.
  const [picked, setPicked] = useState<string | null | undefined>(undefined);
  // Sent here from another page (e.g. Settings): the way back, and where it leads.
  const router = useRouter();
  const back = readReturnPath(useLocationSearch());

  const fetchData = useCallback(
    async (signal?: AbortSignal): Promise<Load> => {
      try {
        const response = await fetch(
          `/api/forecourt/price-change?${new URLSearchParams({ tenantId, stationId })}`,
          { cache: 'no-store', credentials: 'same-origin', signal },
        );
        if (response.status === 403) return { status: 'forbidden' };
        const body = (await response.json().catch(() => null)) as PriceChangeData | null;
        return response.ok && body ? { status: 'ready', data: body } : { status: 'error' };
      } catch {
        return { status: 'error' };
      }
    },
    [tenantId, stationId],
  );
  const refresh = useCallback(async () => setLoad(await fetchData()), [fetchData]);

  useEffect(() => {
    if (initialData) return;
    const controller = new AbortController();
    void fetchData(controller.signal).then((result) => {
      if (!controller.signal.aborted) setLoad(result);
    });
    return () => controller.abort();
  }, [fetchData, initialData]);

  // Sent here to finish one price (e.g. from Settings): that fuel opens straight away.
  const auto =
    back && load.status === 'ready'
      ? (() => {
          const { data } = load;
          const open = data.products.filter(
            (product) =>
              product.change &&
              priceFlowScreen(product.change, product.nozzles, data.capabilities) !== 'waiting',
          );
          return open.length === 1 ? open[0]!.productId : null;
        })()
      : null;
  const active = picked === undefined ? auto : picked;

  const gate: Gate = (run) => {
    if (Date.now() < confirmedUntil.current) void run();
    else setPending(() => run);
  };

  if (load.status === 'loading') return <LoadingState label="Loading prices…" />;
  if (load.status === 'forbidden') {
    return <AccessDeniedState message="Your account cannot change prices at this station." />;
  }
  if (load.status === 'error') {
    return (
      <ErrorState
        title="Prices could not be loaded"
        message="Check your connection and try again."
        action={<Button onClick={() => void refresh()}>Try again</Button>}
      />
    );
  }
  const data = load.data;

  return (
    <div className={active === null ? `${styles.stack} ${styles.listing}` : styles.stack}>
      {active === null ? (
        <div className={styles.top}>
          {back ? (
            <Link className={styles.back} href={back}>
              <span aria-hidden="true">←</span> {returnLabel(back)}
            </Link>
          ) : null}
          <p className={styles.intro}>
            Prices at <span className={styles.station}>{data.station.name}</span>
          </p>
        </div>
      ) : null}
      {data.products.length === 0 ? (
        <p className={styles.empty}>No fuel with a pump is set up here yet.</p>
      ) : (
        <div className={active === null ? styles.cards : undefined}>
          {data.products
            .filter((product) => active === null || product.productId === active)
            .map((product) => (
              <ProductCard
                key={product.productId}
                data={data}
                product={product}
                open={active === product.productId}
                onOpen={() => setPicked(product.productId)}
                onClose={() => setPicked(null)}
                refresh={refresh}
                gate={gate}
                onDenied={() => {
                  confirmedUntil.current = 0;
                }}
                // The price is now in use: take the person straight back to what they were doing.
                onSwitched={back ? () => router.push(back) : undefined}
              />
            ))}
        </div>
      )}
      <StepUpDialog
        open={pending !== null}
        tenantId={tenantId}
        description="Changing a price needs a fresh identity check."
        onCancel={() => setPending(null)}
        onVerified={() => {
          confirmedUntil.current = Date.now() + STEP_UP_REUSE_MS;
          const run = pending;
          setPending(null);
          if (run) void run();
        }}
      />
    </div>
  );
}

type CardProps = {
  data: PriceChangeData;
  product: PriceChangeProduct;
  refresh: () => Promise<void>;
  gate: Gate;
  onDenied: () => void;
  /** Called once the new price is in use. */
  onSwitched?: () => void;
  /** The flow for this fuel is showing, instead of its row in the list. */
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
};

function ProductCard({
  data,
  product,
  refresh,
  gate,
  onDenied,
  onSwitched,
  open,
  onOpen,
  onClose,
}: CardProps) {
  const per = product.unit === 'KILOGRAMS' ? 'kilogram' : 'litre';
  /** Prices read as money ('US$1.50/L'), never as the stored digits ('1.500000'). */
  const shown = (value: string) =>
    formatUnitPriceText(value, product.unit === 'KILOGRAMS' ? 'kg' : 'L');
  const { tenantId } = data;
  const stationId = data.station.id;
  const keys = useRef(new Map<string, string>());
  const attempts = useRef(new Map<string, string>());
  const closed = useRef(new Set<string>());
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>();
  // Set once the new price is in use: the flow then shows its last screen.
  const [finished, setFinished] = useState<string | null>(null);

  const change = product.change;
  const screen = priceFlowScreen(change, product.nozzles, data.capabilities);
  const next = change ? nextPriceChangeStep(change, product.nozzles, data.capabilities) : null;
  const waitingText = !change
    ? 'A manager or owner needs to start a price change.'
    : next && next.step !== 'NONE' && next.blockedBy
      ? whoCanHelp(next.blockedBy)
      : 'This change is on its way.';

  /** One command. A retry of the same body reuses its key, so it can never be applied twice. */
  async function post(url: string, body: Record<string, unknown>): Promise<unknown> {
    const logical = JSON.stringify(body);
    const key = keys.current.get(logical) ?? `price-change-${crypto.randomUUID()}`;
    keys.current.set(logical, key);
    const response = await fetch(url, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', 'idempotency-key': key },
      body: JSON.stringify(body),
    });
    const payload = (await response.json().catch(() => null)) as {
      message?: string;
      priceId?: string;
      data?: { priceId?: string };
    } | null;
    if (!response.ok) {
      if (response.status === 403) onDenied();
      throw new Error(friendlySetupError(response.status, payload?.message));
    }
    keys.current.delete(logical);
    return payload;
  }

  /** Runs `work`, then reloads. Any failure is shown in words and nothing further is attempted. */
  async function run(work: () => Promise<string>) {
    setBusy(true);
    setOutcome(undefined);
    try {
      setOutcome({ kind: 'success', message: await work() });
    } catch (error) {
      setOutcome({
        kind: 'error',
        message:
          error instanceof Error
            ? error.message
            : 'That could not be saved. Check your connection and try again.',
      });
    } finally {
      setBusy(false);
      await refresh();
    }
  }

  async function advance(
    state: string | null,
    priceId: string | null,
    unitPrice: string,
    version: number,
    plannedStart?: Date,
  ) {
    const plan = quickSteps(state, data.capabilities, version);
    let id = priceId;
    for (const { step, expectedVersion } of plan.run) {
      if (step === 'DRAFT') {
        const created = (await post('/api/setup/commands', {
          commandType: 'DraftPriceChange',
          tenantId,
          stationId,
          productId: product.productId,
          unitPrice,
          currency: 'USD',
          effectiveFrom: (plannedStart ?? new Date()).toISOString(),
        })) as { priceId?: string; data?: { priceId?: string } } | null;
        id = created?.priceId ?? created?.data?.priceId ?? null;
        if (!id)
          throw new Error('The price was saved but could not be found again. Reload the page.');
      } else {
        await post('/api/forecourt/commands', {
          commandType: COMMAND_OF[step],
          tenantId,
          stationId,
          priceId: id,
          expectedVersion,
        });
      }
    }
    return plan.stoppedAt;
  }

  /** Saves the typed price and takes it as far as this person is allowed. */
  function savePrice(unitPrice: string, plannedStart: Date | null) {
    gate(() =>
      run(async () => {
        const stoppedAt = await advance(null, null, unitPrice, 0, plannedStart ?? undefined);
        return stoppedAt ? `Saved. ${whoCanHelp(stoppedAt)}` : 'Saved. Now read the pump meters.';
      }),
    );
  }

  function continueChange() {
    if (!change) return;
    gate(() =>
      run(async () => {
        const stoppedAt = await advance(
          change.state,
          change.priceId,
          change.unitPrice,
          change.version,
        );
        return stoppedAt ? whoCanHelp(stoppedAt) : 'Done. Next step below.';
      }),
    );
  }

  /** The command that puts the price in use, then the way out of the flow. */
  async function switchOn(priceChange: NonNullable<typeof change>) {
    await post('/api/forecourt/commands', {
      commandType: 'ActivatePriceChange',
      tenantId,
      stationId,
      priceId: priceChange.priceId,
      expectedVersion: priceChange.version,
    });
    const message = `${product.name} now sells at ${shown(priceChange.unitPrice)}.`;
    setFinished(message);
    onSwitched?.();
    return message;
  }

  function activate() {
    if (!change) return;
    gate(() => run(() => switchOn(change)));
  }

  /** Reads every pump for the old price, then the new one, then switches the price on. */
  function saveReadings(values: Record<string, string>, attendantId: string) {
    if (!change || !data.shift || !attendantId) return;
    const shift = data.shift;
    const todo = product.nozzles.filter((nozzle) => !nozzle.done);
    gate(() =>
      run(async () => {
        const base = {
          tenantId,
          stationId,
          businessDayId: shift.businessDayId,
          shiftId: shift.id,
          responsibleAttendantId: attendantId,
          readingStatus: 'AVAILABLE',
        };
        const boundaryId = (kind: string, nozzleId: string) => {
          const slot = `${change.priceId}:${nozzleId}:${kind}`;
          const id = attempts.current.get(slot) ?? crypto.randomUUID();
          attempts.current.set(slot, id);
          return id;
        };
        // Every pump is read for the old price first, then for the new one, so no old-price litres
        // are ever counted after the switch starts.
        for (const nozzle of todo) {
          const slot = `${change.priceId}:${nozzle.nozzleId}:closed`;
          if (nozzle.closed || closed.current.has(slot)) continue;
          await post('/api/forecourt/commands', {
            ...base,
            commandType: 'ConfirmBoundary',
            boundaryId: boundaryId('close', nozzle.nozzleId),
            nozzleId: nozzle.nozzleId,
            meterInstallationId: nozzle.meterInstallationId,
            reason: 'SHIFT_CLOSE',
            readingValue: values[nozzle.nozzleId],
            expectedVersion: shift.version,
          });
          closed.current.add(slot);
        }
        for (const nozzle of todo) {
          await post('/api/forecourt/commands', {
            ...base,
            commandType: 'ConfirmPriceChangeBoundary',
            boundaryId: boundaryId('change', nozzle.nozzleId),
            nozzleId: nozzle.nozzleId,
            meterInstallationId: nozzle.meterInstallationId,
            reason: 'PRICE_CHANGE',
            readingValue: values[nozzle.nozzleId],
            priceChangeId: change.priceId,
            expectedVersion: change.version,
          });
        }
        if (!data.capabilities.activate) {
          return `Pump readings saved. ${whoCanHelp('activate')}`;
        }
        return switchOn(change);
      }),
    );
  }

  function close() {
    setFinished(null);
    setOutcome(undefined);
    onClose();
  }

  if (open) {
    return (
      <PriceFlow
        data={data}
        product={product}
        screen={screen}
        waitingText={waitingText}
        busy={busy}
        outcome={outcome}
        finished={finished}
        shown={shown}
        per={per}
        onSavePrice={savePrice}
        onContinue={continueChange}
        onSaveReadings={saveReadings}
        onSwitch={activate}
        onClearOutcome={() => setOutcome(undefined)}
        onClose={close}
      />
    );
  }

  const action = priceFlowAction(screen);
  return (
    <section className={styles.tile} aria-label={product.name}>
      <div className={styles.identity}>
        <h2 className={styles.fuelName}>{product.name}</h2>
        {change ? (
          <p className={styles.next}>
            <span className={styles.nextLabel}>New price</span>
            <strong>{shown(change.unitPrice)}</strong>
            {change.plannedFrom ? (
              <span className={styles.nextWhen}>
                from {stationDateTime(change.plannedFrom, data.station.timezone)}
              </span>
            ) : null}
          </p>
        ) : null}
        {screen === 'waiting' ? <p className={styles.muted}>{waitingText}</p> : null}
      </div>
      <div className={styles.now}>
        <span className={styles.eyebrow}>In use now</span>
        <span className={styles.nowValue}>
          {product.currentPrice === null ? 'No price yet' : shown(product.currentPrice)}
        </span>
      </div>
      {action ? (
        <Button variant={change ? 'primary' : 'secondary'} onClick={onOpen}>
          {action}
        </Button>
      ) : null}

      {product.history && product.history.length > 0 ? (
        <details className={styles.history}>
          <summary>Price history</summary>
          <ul>
            {product.history.map((entry) => (
              <li key={entry.priceId}>
                <strong>{shown(entry.unitPrice)}</strong> from{' '}
                {stationDateTime(entry.startedAt, data.station.timezone)}
                {entry.endedAt
                  ? ` to ${stationDateTime(entry.endedAt, data.station.timezone)}`
                  : ' (in use now)'}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}

type FlowStep = 'price' | 'review' | 'approve' | 'meters' | 'check' | 'switch' | 'waiting';

const APPROVE_TITLE: Record<string, string> = {
  DRAFT: 'Send the new price of {fuel} for approval',
  PENDING_APPROVAL: 'Approve the new price of {fuel}',
  APPROVED: 'Get the new price of {fuel} ready',
};

type FlowProps = {
  data: PriceChangeData;
  product: PriceChangeProduct;
  screen: PriceFlowScreen;
  waitingText: string;
  busy: boolean;
  outcome?: Outcome;
  /** The sentence shown once the price is in use. */
  finished: string | null;
  shown: (value: string) => string;
  per: string;
  onSavePrice: (unitPrice: string, plannedStart: Date | null) => void;
  onContinue: () => void;
  onSaveReadings: (values: Record<string, string>, attendantId: string) => void;
  onSwitch: () => void;
  onClearOutcome: () => void;
  onClose: () => void;
};

/**
 * One fuel's price, one question per screen: the new price, a check, the pump meters, a check,
 * then the switch. Where it opens, and where it goes after a save, follows the change on the
 * server, so a reload or another person finishing a step always lands on the right screen.
 */
function PriceFlow({
  data,
  product,
  screen,
  waitingText,
  busy,
  outcome,
  finished,
  shown,
  per,
  onSavePrice,
  onContinue,
  onSaveReadings,
  onSwitch,
  onClearOutcome,
  onClose,
}: FlowProps) {
  const change = product.change;
  // Fixed when the flow opens, so "Step 2 of 4" does not change under the person.
  const [sequence] = useState(() => priceFlowSequence(screen));
  const wizard = useWizard<FlowStep>({ start: screen, sequence, onCancel: onClose });
  const { show } = wizard;
  const lastScreen = useRef(screen);
  useEffect(() => {
    if (lastScreen.current === screen) return;
    lastScreen.current = screen;
    show(screen);
  }, [screen, show]);

  const [typed, setTyped] = useState('');
  const [startsAt, setStartsAt] = useState('');
  const [value, setValue] = useState('');
  const [planned, setPlanned] = useState<Date | null>(null);
  const [readings, setReadings] = useState<Record<string, string>>({});
  const [checked, setChecked] = useState<Record<string, string>>({});
  const [attendantId, setAttendantId] = useState(data.attendants[0]?.id ?? '');

  const shownWizard = { ...wizard, total: sequence.length };
  const alone = { ...wizard, position: 1, total: 0 };
  const timezone = data.station.timezone;
  const todo = product.nozzles.filter((nozzle) => !nozzle.done);
  const result = outcome ? (
    <p
      className={outcome.kind === 'error' ? styles.messageError : styles.message}
      role={outcome.kind === 'error' ? 'alert' : 'status'}
    >
      {outcome.message}
    </p>
  ) : null;

  let body: ReactNode;

  if (finished) {
    body = (
      <WizardStep wizard={alone} title={finished}>
        <div>
          <Button onClick={onClose}>Back to prices</Button>
        </div>
      </WizardStep>
    );
  } else if (wizard.step === 'waiting') {
    body = (
      <WizardStep wizard={alone} title={product.name}>
        <WizardNotice>{waitingText}</WizardNotice>
        {result}
        <div>
          <Button variant="secondary" onClick={onClose}>
            Back to prices
          </Button>
        </div>
      </WizardStep>
    );
  } else if (wizard.step === 'price') {
    body = (
      <WizardStep
        wizard={shownWizard}
        title={`What is the new price per ${per} of ${product.name}?`}
        hint={product.currentPrice ? `Now ${shown(product.currentPrice)}` : 'No price yet'}
      >
        <NumericInput
          id="price"
          label={`New price per ${per}`}
          unit={`US$ per ${product.unit === 'KILOGRAMS' ? 'kg' : 'L'}`}
          value={typed}
          error={wizard.errors.price}
          required
          autoComplete="off"
          placeholder="1.65"
          onChange={(event) => setTyped(event.target.value)}
        />
        <Field id="starts-at" label="Planned start" optional error={wizard.errors['starts-at']}>
          <input
            id="starts-at"
            type="datetime-local"
            value={startsAt}
            onChange={(event) => setStartsAt(event.target.value)}
          />
        </Field>
        <WizardActions
          wizard={wizard}
          onContinue={() => {
            const checkedPrice = checkNewPrice(typed, product.currentPrice, product.unit);
            const errors: Record<string, string> = {};
            if (!checkedPrice.ok) errors.price = checkedPrice.message;
            // The planned start is typed in the station's own time, never the browser's.
            const plannedText = startsAt.trim();
            const plannedStart = plannedText ? stationLocalToInstant(plannedText, timezone) : null;
            if (plannedText && !plannedStart) {
              errors['starts-at'] =
                'Enter the date and time the new price should start, or leave it empty.';
            }
            if (wizard.advance(errors, 'review', 'review') && checkedPrice.ok) {
              setValue(checkedPrice.value);
              setPlanned(plannedStart);
            }
          }}
        />
      </WizardStep>
    );
  } else if (wizard.step === 'review') {
    const plan = quickSteps(null, data.capabilities);
    body = (
      <WizardStep wizard={shownWizard} title={`Check the new price of ${product.name}`}>
        <WizardSummary>
          <WizardSummaryRow label="Now">
            {product.currentPrice === null ? 'No price yet' : shown(product.currentPrice)}
          </WizardSummaryRow>
          <WizardSummaryRow label="New price" onChange={() => wizard.change('price')}>
            {shown(value)}
          </WizardSummaryRow>
          <WizardSummaryRow label="Starts" onChange={() => wizard.change('price')}>
            {planned
              ? stationDateTime(planned.toISOString(), timezone)
              : 'When the meters are read'}
          </WizardSummaryRow>
        </WizardSummary>
        <WizardNotice>
          {plan.stoppedAt
            ? `Saved and sent on. ${whoCanHelp(plan.stoppedAt)}`
            : 'Saved and approved. Next: read the pump meters.'}
        </WizardNotice>
        {result}
        <WizardActions
          wizard={wizard}
          busy={busy}
          continueLabel="Save the new price"
          onContinue={() => {
            onClearOutcome();
            onSavePrice(value, planned);
          }}
        />
      </WizardStep>
    );
  } else if (wizard.step === 'approve' && change) {
    body = (
      <WizardStep
        wizard={shownWizard}
        title={(APPROVE_TITLE[change.state] ?? 'Move the new price of {fuel} on').replace(
          '{fuel}',
          product.name,
        )}
      >
        <WizardSummary>
          <WizardSummaryRow label="Now">
            {product.currentPrice === null ? 'No price yet' : shown(product.currentPrice)}
          </WizardSummaryRow>
          <WizardSummaryRow label="New price">{shown(change.unitPrice)}</WizardSummaryRow>
        </WizardSummary>
        {result}
        <WizardActions
          wizard={wizard}
          busy={busy}
          continueLabel="Continue"
          onContinue={() => {
            onClearOutcome();
            onContinue();
          }}
        />
      </WizardStep>
    );
  } else if (wizard.step === 'meters' && change) {
    const blocker = readingsBlocker(data, product);
    body = (
      <WizardStep
        wizard={shownWizard}
        title={`What do the pump meters of ${product.name} show now?`}
        hint="Pumps must not sell meanwhile."
      >
        {blocker ? (
          <>
            <p className={styles.blocker}>{blocker}</p>
            <div>
              <Button variant="secondary" onClick={onClose}>
                Back to prices
              </Button>
            </div>
          </>
        ) : (
          <>
            {data.attendants.length > 1 ? (
              <Field id="who" label="Who is reading the meters?">
                <select
                  id="who"
                  className={styles.who}
                  value={attendantId}
                  onChange={(event) => setAttendantId(event.target.value)}
                >
                  {data.attendants.map((attendant) => (
                    <option key={attendant.id} value={attendant.id}>
                      {attendant.name}
                    </option>
                  ))}
                </select>
              </Field>
            ) : null}
            <ul className={styles.readingList}>
              {todo.map((nozzle) => (
                <li key={nozzle.nozzleId} className={styles.reading}>
                  <NumericInput
                    id={`reading-${nozzle.nozzleId}`}
                    label={nozzle.label}
                    hint={nozzle.lastReading ? `Last reading: ${nozzle.lastReading}` : undefined}
                    error={wizard.errors[`reading-${nozzle.nozzleId}`]}
                    autoComplete="off"
                    value={readings[nozzle.nozzleId] ?? ''}
                    onChange={(event) =>
                      setReadings((current) => ({
                        ...current,
                        [nozzle.nozzleId]: event.target.value,
                      }))
                    }
                  />
                </li>
              ))}
            </ul>
            {result}
            <WizardActions
              wizard={wizard}
              onContinue={() => {
                const errors: Record<string, string> = {};
                const values: Record<string, string> = {};
                for (const nozzle of todo) {
                  const check = checkCutoverReading(
                    readings[nozzle.nozzleId] ?? '',
                    nozzle.lastReading,
                  );
                  if (check.ok) values[nozzle.nozzleId] = check.value;
                  else errors[`reading-${nozzle.nozzleId}`] = check.message;
                }
                if (!attendantId) errors.who = 'Choose who is reading the meters.';
                onClearOutcome();
                if (wizard.advance(errors, 'check', 'check')) setChecked(values);
              }}
            />
          </>
        )}
      </WizardStep>
    );
  } else if (wizard.step === 'check' && change) {
    const reader = data.attendants.find((attendant) => attendant.id === attendantId);
    body = (
      <WizardStep wizard={shownWizard} title={`Check the meter readings of ${product.name}`}>
        <WizardSummary>
          {todo.map((nozzle) => (
            <WizardSummaryRow
              key={nozzle.nozzleId}
              label={nozzle.label}
              onChange={() => wizard.change('meters')}
            >
              {checked[nozzle.nozzleId]}
            </WizardSummaryRow>
          ))}
          {data.attendants.length > 1 && reader ? (
            <WizardSummaryRow label="Read by" onChange={() => wizard.change('meters')}>
              {reader.name}
            </WizardSummaryRow>
          ) : null}
        </WizardSummary>
        <WizardNotice>
          {data.capabilities.activate
            ? `Puts ${shown(change.unitPrice)} in use now.`
            : `Readings are saved. ${whoCanHelp('activate')}`}
        </WizardNotice>
        {result}
        <WizardActions
          wizard={wizard}
          busy={busy}
          continueLabel={
            data.capabilities.activate ? 'Save and switch the price' : 'Save the readings'
          }
          onContinue={() => {
            onClearOutcome();
            onSaveReadings(checked, attendantId);
          }}
        />
      </WizardStep>
    );
  } else if (wizard.step === 'switch' && change) {
    body = (
      <WizardStep
        wizard={alone}
        title={`Start using ${shown(change.unitPrice)} for ${product.name}?`}
      >
        {result}
        <WizardActions
          wizard={wizard}
          busy={busy}
          continueLabel={`Switch to ${shown(change.unitPrice)} now`}
          onContinue={() => {
            onClearOutcome();
            onSwitch();
          }}
        />
      </WizardStep>
    );
  } else {
    body = (
      <WizardStep wizard={alone} title={product.name}>
        <WizardNotice>{waitingText}</WizardNotice>
        <div>
          <Button variant="secondary" onClick={onClose}>
            Back to prices
          </Button>
        </div>
      </WizardStep>
    );
  }

  return <WizardCard>{body}</WizardCard>;
}
