'use client';

import { useEffect, useState } from 'react';

import { Button, Field, NumericInput } from '@/design-system/primitives';
import { formatBusinessDate } from '@/design-system/formatters';
import {
  WizardActions,
  WizardNotice,
  WizardStep,
  WIZARD_REVIEW_HINT,
  WizardSummary,
  WizardSummaryRow,
  useWizard,
} from '@/design-system/wizard';
import { RECORDING_FLOOR_DATE } from '@/platform/domain/recording-floor';
import { WizardAnother } from '@/design-system/wizard-kit';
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
  backdatedOutcome,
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
  /** What happens when the price starts on a day that has already passed. */
  backdatedOutcome: string;
  /** Today at the station (YYYY-MM-DD); a price cannot start after it. */
  today: string | null;
  /** Says if the same price already starts on that day. Checked on the form. */
  sameDayProblem: (price: string, day: string) => string | null;
  /** The day to start the price on when the form opens, e.g. the day being recorded. */
  startsOn?: string | null;
  /** Adds the new price to the waiting changes. */
  onStage: (price: string, startsOn: string | null) => void;
  /** Takes a waiting price one step further. */
  onAdvance: (priceId: string) => void;
  /** Cancels a waiting price now. Resolves to a sentence when it could not be cancelled. */
  onCancelPrice?: (priceId: string) => Promise<string | null>;
  onAnother: () => void;
  onFinish: () => void;
  onCancel: () => void;
}) {
  const sequence = priceSteps();
  const wizard = useWizard<Screen>({
    start: waiting.length > 0 ? 'waiting' : 'price',
    sequence,
    onCancel,
  });
  const [typed, setTyped] = useState('');
  const [value, setValue] = useState('');
  const [day, setDay] = useState(startsOn ?? '');
  const [chosenDay, setChosenDay] = useState('');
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
        <WizardNotice>
          Changing a price needs the right to suggest one. Ask the owner or a manager.
        </WizardNotice>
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
        hint="Deal with it first. Then you can set another price."
      >
        <WizardSummary>
          {waiting.map(({ price, label, canCancel }) => (
            <WizardSummaryRow key={price.id} label={describePriceState(price.state)}>
              <strong>{priceText(price.unitPrice, word)}</strong>{' '}
              {canCancel && onCancelPrice ? (
                confirming === price.id ? (
                  <span role="alertdialog" aria-label="Cancel this price?">
                    <span>
                      Cancel the price of {priceText(price.unitPrice, word)}? It will not be used.
                      This is written to the activity log.
                    </span>{' '}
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
                <span>Waiting for someone with the right to take it further.</span>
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
            That change is separate. You can still set the price for {formatBusinessDate(startsOn)}.{' '}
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
        hint={current ? `It costs ${priceText(current, word)} now.` : 'It has no price yet.'}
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
          hint="Leave empty to start it as soon as it is approved. Pick an earlier day, back to 01 Jan 2026, to record days that already passed."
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
              ? `That is less than a tenth of the price now (${priceText(current, word)}).`
              : `That is more than ${PRICE_JUMP_FACTOR} times the price now (${priceText(current, word)}).`}{' '}
            Check for a misplaced decimal point. If it is right, press Continue again.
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
            wizard.advance(ok ? {} : errors, 'review', 'review');
          }}
        />
      </WizardStep>
    );
  }

  if (wizard.step === 'review') {
    return (
      <WizardStep
        wizard={shown}
        title={`Check the new price of ${fuelName}`}
        hint={WIZARD_REVIEW_HINT}
      >
        <WizardSummary>
          <WizardSummaryRow label="Now">{priceText(current, word)}</WizardSummaryRow>
          <WizardSummaryRow label="New price" onChange={() => wizard.change('price')}>
            {priceText(value, word)}
          </WizardSummaryRow>
          <WizardSummaryRow label="Starts" onChange={() => wizard.change('price')}>
            {chosenDay ? formatBusinessDate(chosenDay) : 'As soon as it is approved'}
          </WizardSummaryRow>
        </WizardSummary>
        <WizardNotice>{isBackdated(chosenDay, today) ? backdatedOutcome : outcome}</WizardNotice>
        {waiting.length > 0 ? (
          <WizardNotice>
            {waiting.length === 1 ? 'The price already waiting' : 'The prices already waiting'} (
            {waiting.map(({ price }) => priceText(price.unitPrice, word)).join(', ')}) stays
            waiting. This does not change it or remove it.
          </WizardNotice>
        ) : null}
        <WizardActions
          wizard={wizard}
          continueLabel="Use this price"
          onContinue={() => {
            onStage(value, chosenDay || null);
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
