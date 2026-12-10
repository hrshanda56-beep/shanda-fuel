'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';

import { Button, Field, NumericInput } from '@/design-system/primitives';
import { formatBusinessDate } from '@/design-system/formatters';
import {
  WizardActions,
  WizardNotice,
  WizardStep,
  WizardSummary,
  WizardSummaryRow,
  useWizard,
} from '@/design-system/wizard';
import { RECORDING_FLOOR_DATE } from '@/platform/domain/recording-floor';
import { WizardAnother, WizardOptions } from '@/design-system/wizard-kit';
import type { SetupPrice } from '../contracts';
import { describePriceState } from '../guided-setup';
import {
  checkPrice,
  isBackdated,
  isPriceDrop,
  isPriceJump,
  PRICE_JUMP_FACTOR,
  priceSteps,
  priceText,
  startDayProblem,
  type PriceStart,
  type PriceStep,
  type UnitWord,
} from '../price-wizard';

type Screen = PriceStep | 'waiting' | 'done';

/** A price that is already on its way, and what this person may do to take it further. */
export type WaitingPrice = {
  price: SetupPrice;
  /** The button text, or null when this person cannot take it further. */
  label: string | null;
  /** This person may cancel it (owners and managers, before it starts). */
  canCancel?: boolean;
};

/**
 * Change the price of one fuel (#249): one question, then a check screen that says in plain words
 * what happens. Nothing is saved here. The page that opens it keeps the change in its list of
 * waiting changes, to be reviewed and saved once.
 */
export function PriceWizard({
  fuelName,
  word,
  current,
  waiting,
  canRequest,
  outcome,
  laterOutcome,
  backdatedOutcome,
  readingsHref,
  today,
  sameDayProblem,
  startsOn,
  onStage,
  onAdvance,
  onCancelPrice,
  onAnother,
  onFinish,
  onCancel,
}: {
  fuelName: string;
  word: UnitWord;
  /** The price in use now, or null for a fuel with none. */
  current: string | null;
  /** Prices already waiting for the next step. A new one cannot start until they are dealt with. */
  waiting: readonly WaitingPrice[];
  /** Whether this person may suggest a price at all. */
  canRequest: boolean;
  /** What will happen after saving, e.g. "It is sent for approval…". */
  outcome: string;
  /** The same, when the person chose to start it later. Null when they are not asked. */
  laterOutcome: string | null;
  /** What happens when the price starts on a day that has already passed. */
  backdatedOutcome: string;
  /** Where the pump meters are read, with the way back to this screen. Shown when a change needs them. */
  readingsHref?: string;
  /** Today at the station (YYYY-MM-DD); a price cannot start after it. */
  today: string | null;
  /** Says if the same price already starts on that day. Checked on the form. */
  sameDayProblem: (price: string, day: string) => string | null;
  /** The day to start the price on when the form opens, e.g. the day being recorded. */
  startsOn?: string | null;
  /** Adds the new price to the waiting changes. */
  onStage: (price: string, startsOn: string | null, start: PriceStart) => void;
  /** Takes a waiting price one step further. */
  onAdvance: (priceId: string) => void;
  /** Cancels a waiting price now. Resolves to a sentence when it could not be cancelled. */
  onCancelPrice?: (priceId: string) => Promise<string | null>;
  onAnother: () => void;
  onFinish: () => void;
  onCancel: () => void;
}) {
  const asksWhen = laterOutcome !== null;
  const sequence = priceSteps(asksWhen);
  const wizard = useWizard<Screen>({
    start: waiting.length > 0 ? 'waiting' : 'price',
    sequence,
    onCancel,
  });
  const [typed, setTyped] = useState('');
  const [value, setValue] = useState('');
  const [day, setDay] = useState(startsOn ?? '');
  const [chosenDay, setChosenDay] = useState('');
  // Used as soon as it is saved, unless the person says later.
  const [start, setStart] = useState<PriceStart>('now');
  // A price more than 10 times the current one needs a second press to go on.
  const [jumpSeen, setJumpSeen] = useState<string | null>(null);
  const [moved, setMoved] = useState<ReadonlySet<string>>(new Set());
  // The price being asked about, and what came back from the last cancel.
  const [confirming, setConfirming] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState('');
  const [cancelledText, setCancelledText] = useState('');
  const { step: wizardStep, go: wizardGo } = wizard;
  // Once the last waiting price is cancelled, the person can set the replacement straight away.
  useEffect(() => {
    if (wizardStep === 'waiting' && waiting.length === 0 && cancelledText) wizardGo('price');
  }, [wizardStep, waiting.length, cancelledText, wizardGo]);
  const shown = { ...wizard, total: sequence.length };
  const alone = { ...wizard, position: 1, total: 0 };
  const per = word === 'kilogram' ? 'kilogram' : 'litre';

  if (!canRequest && waiting.length === 0) {
    return (
      <WizardStep wizard={alone} title="You cannot change prices">
        <WizardNotice>Ask the owner or a manager.</WizardNotice>
        <div>
          <Button variant="secondary" onClick={onCancel}>
            Back
          </Button>
        </div>
      </WizardStep>
    );
  }

  if (wizard.step === 'waiting') {
    return (
      <WizardStep
        wizard={alone}
        title={waiting.length === 1 ? 'A new price is already waiting' : 'New prices are waiting'}
      >
        <WizardSummary>
          {waiting.map(({ price, label, canCancel }) => (
            <WizardSummaryRow key={price.id} label={describePriceState(price.state)}>
              <strong>{priceText(price.unitPrice, word)}</strong>{' '}
              {canCancel && onCancelPrice ? (
                confirming === price.id ? (
                  <span role="alertdialog" aria-label="Cancel this price?">
                    <span>Cancel {priceText(price.unitPrice, word)}? It will not be used.</span>{' '}
                    <Button
                      size="sm"
                      disabled={cancelling}
                      onClick={async () => {
                        setCancelling(true);
                        setCancelError('');
                        const problem = await onCancelPrice(price.id);
                        setCancelling(false);
                        if (problem) {
                          setCancelError(problem);
                          return;
                        }
                        setConfirming(null);
                        setCancelledText(priceText(price.unitPrice, word));
                      }}
                    >
                      Yes, cancel this price
                    </Button>{' '}
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={cancelling}
                      onClick={() => setConfirming(null)}
                    >
                      Keep it
                    </Button>
                  </span>
                ) : (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setCancelError('');
                      setConfirming(price.id);
                    }}
                  >
                    Cancel this price
                  </Button>
                )
              ) : null}{' '}
              {label ? (
                moved.has(price.id) ? (
                  <span>Added to your changes.</span>
                ) : (
                  <Button
                    size="sm"
                    onClick={() => {
                      onAdvance(price.id);
                      setMoved((current) => new Set(current).add(price.id));
                    }}
                  >
                    {label}
                  </Button>
                )
              ) : (
                <span>Needs someone with the right.</span>
              )}
            </WizardSummaryRow>
          ))}
        </WizardSummary>
        {cancelError ? (
          <p className="field-error" role="alert">
            {cancelError}
          </p>
        ) : null}
        {cancelledText ? (
          <WizardNotice>The price of {cancelledText} was cancelled.</WizardNotice>
        ) : null}
        {startsOn ? (
          <WizardNotice>
            <Button size="sm" variant="secondary" onClick={() => wizard.go('price')}>
              Set the price for {formatBusinessDate(startsOn)}
            </Button>
          </WizardNotice>
        ) : null}
        <WizardActions wizard={wizard} onContinue={() => wizard.go('done')} />
      </WizardStep>
    );
  }

  if (wizard.step === 'price') {
    return (
      <WizardStep
        wizard={shown}
        title={`What is the new price per ${per} of ${fuelName}?`}
        hint={current ? `Now ${priceText(current, word)}` : 'No price yet'}
      >
        <NumericInput
          id="price"
          label={`New price per ${per}`}
          unit={`US$ per ${per === 'litre' ? 'L' : 'kg'}`}
          value={typed}
          error={wizard.errors.price}
          required
          autoComplete="off"
          onChange={(event) => setTyped(event.target.value)}
        />
        <Field
          id="price-starts-on"
          label="Starts on"
          optional
          hint="Leave empty to start on approval. An earlier day records a past price."
          error={wizard.errors.day}
        >
          <input
            id="price-starts-on"
            type="date"
            value={day}
            min={RECORDING_FLOOR_DATE}
            max={today ?? undefined}
            onChange={(event) => setDay(event.target.value)}
          />
        </Field>
        {jumpSeen !== null && jumpSeen === typed.trim() ? (
          <WizardNotice>
            {isPriceDrop(typed.trim(), current)
              ? `Less than a tenth of the price now (${priceText(current, word)}).`
              : `More than ${PRICE_JUMP_FACTOR} times the price now (${priceText(current, word)}).`}{' '}
            Check the decimal point. If it is right, press Continue again.
          </WizardNotice>
        ) : null}
        <WizardActions
          wizard={wizard}
          onContinue={() => {
            // The same price on a different day is allowed; the same day twice is not.
            const checked = checkPrice(typed, day ? null : current, word);
            const dayProblem = startDayProblem(day, today);
            const clash = checked.ok ? sameDayProblem(checked.value, day) : null;
            if (checked.ok && !dayProblem && !clash) {
              if (
                (isPriceJump(checked.value, current) || isPriceDrop(checked.value, current)) &&
                jumpSeen !== typed.trim()
              ) {
                setJumpSeen(typed.trim());
                wizard.advance({}, 'price', 'price');
                return;
              }
              setValue(checked.value);
              setChosenDay(day);
            }
            const errors: Record<string, string> = {};
            if (!checked.ok) errors.price = checked.message;
            if (clash) errors.price = clash;
            if (dayProblem) errors.day = dayProblem;
            const ok = Object.keys(errors).length === 0;
            wizard.advance(ok ? {} : errors, asksWhen ? 'when' : 'review', 'review');
          }}
        />
      </WizardStep>
    );
  }

  if (wizard.step === 'when') {
    return (
      <WizardStep wizard={shown} title={`When should ${fuelName} start using the new price?`}>
        <WizardOptions<PriceStart>
          label="When the new price starts being used"
          name="price-start"
          value={start}
          onPick={setStart}
          options={[
            {
              value: 'now',
              label: 'Now',
              detail: 'Used for sales as soon as you save.',
            },
            {
              value: 'later',
              label: 'Later',
              detail: 'Saved and approved. You start it when ready.',
            },
          ]}
        />
        <WizardActions wizard={wizard} onContinue={() => wizard.advance({}, 'review', 'review')} />
      </WizardStep>
    );
  }

  if (wizard.step === 'review') {
    const later = asksWhen && start === 'later';
    return (
      <WizardStep wizard={shown} title={`Check the new price of ${fuelName}`}>
        <WizardSummary>
          <WizardSummaryRow label="Now">{priceText(current, word)}</WizardSummaryRow>
          <WizardSummaryRow label="New price" onChange={() => wizard.change('price')}>
            {priceText(value, word)}
          </WizardSummaryRow>
          <WizardSummaryRow label="Starts" onChange={() => wizard.change('price')}>
            {chosenDay ? formatBusinessDate(chosenDay) : 'On approval'}
          </WizardSummaryRow>
          {asksWhen ? (
            <WizardSummaryRow label="Use it" onChange={() => wizard.change('when')}>
              {later ? 'Later' : 'Now'}
            </WizardSummaryRow>
          ) : null}
        </WizardSummary>
        {/* "Use it: Now" already says it; only say more when there is more to say. */}
        {asksWhen && !later && !isBackdated(chosenDay, today) ? null : (
          <WizardNotice>
            {later && laterOutcome
              ? laterOutcome
              : isBackdated(chosenDay, today)
                ? backdatedOutcome
                : outcome}
          </WizardNotice>
        )}
        {!later && current && readingsHref && !isBackdated(chosenDay, today) ? (
          <WizardNotice>
            <strong>Read the pump meters first.</strong>{' '}
            <Link className="button button-secondary button-sm" href={readingsHref}>
              Read the meters
            </Link>
          </WizardNotice>
        ) : null}
        {waiting.length > 0 ? (
          <WizardNotice>
            Already waiting, left as it is:{' '}
            {waiting.map(({ price }) => priceText(price.unitPrice, word)).join(', ')}
          </WizardNotice>
        ) : null}
        <WizardActions
          wizard={wizard}
          continueLabel="Use this price"
          onContinue={() => {
            onStage(value, chosenDay || null, asksWhen ? start : 'now');
            wizard.go('done');
          }}
        />
      </WizardStep>
    );
  }

  return (
    <WizardAnother
      wizard={alone}
      title="Do you want to change something else?"
      onYes={onAnother}
      onNo={onFinish}
    />
  );
}
