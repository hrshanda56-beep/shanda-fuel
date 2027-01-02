'use client';

import { useState } from 'react';
import { ErrorState, Field } from '@/design-system/primitives';
import {
  useWizard,
  WIZARD_REVIEW_HINT,
  WizardActions,
  WizardCard,
  WizardStep,
  WizardSummary,
  WizardSummaryRow,
} from '@/design-system/wizard';
import { TransporterField } from '../../release-notes/ui/transporter-field';
import {
  OVER_LOADED_MESSAGE,
  TRANSPORTER_MESSAGE,
  deliveredOverLoaded,
  transportProblems,
} from '../transport';
import { litresText } from '../../release-notes/sord';
import { TransportFields, transportSummary } from './transport-fields';

export type TransportAnswers = {
  /** Empty when nothing has arrived yet. */
  delivered: string;
  /** Only filled when no transporter was on record. */
  transporter: string;
  rate: string;
  shorts: string;
};

type Step = 'delivered' | 'who' | 'price' | 'review';

/**
 * Changes what a transporter is paid, one question at a time: how much arrived (when the screen
 * does not already know), who carried it (when nobody is recorded), the price and shorts, then a
 * check before anything is saved.
 */
export function TransportWizard({
  start,
  loaded,
  received,
  transporter,
  transporters,
  busy,
  error,
  onCancel,
  onSave,
}: {
  start: TransportAnswers;
  /** Set when the litres delivered are asked here; the most that can be entered. */
  loaded?: string;
  /** The litres received when they are already on record. */
  received?: string;
  transporter: string | null;
  transporters: readonly string[];
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onSave: (answers: TransportAnswers) => void;
}) {
  const [delivered, setDelivered] = useState(start.delivered);
  const [who, setWho] = useState(start.transporter);
  const [rate, setRate] = useState(start.rate);
  const [shorts, setShorts] = useState(start.shorts);
  const asksDelivered = loaded !== undefined;
  const arrived = asksDelivered ? delivered.trim() || null : (received ?? null);
  // Shorts come off a price, so taking the price away takes them with it.
  const keptShorts = rate.trim() ? shorts.trim() : '';

  const sequence: readonly Step[] = [
    ...(asksDelivered ? (['delivered'] as const) : []),
    ...(transporter ? [] : (['who'] as const)),
    'price',
    'review',
  ];
  const wizard = useWizard<Step>({ start: sequence[0]!, sequence, onCancel });
  const { step, errors } = wizard;

  const problems = transportProblems(rate, keptShorts, arrived);
  const deliveredProblem = !delivered.trim()
    ? null
    : !/^\d{1,12}(\.\d{1,3})?$/.test(delivered.trim())
      ? 'Enter the litres delivered as a number.'
      : deliveredOverLoaded(delivered, loaded ?? '')
        ? OVER_LOADED_MESSAGE
        : null;
  const checks: Record<Exclude<Step, 'review'>, Record<string, string>> = {
    delivered: asksDelivered && deliveredProblem ? { 'tw-delivered': deliveredProblem } : {},
    who: {},
    price: {
      ...(problems.rate ? { 'tw-rate': problems.rate } : {}),
      ...(problems.shorts ? { 'tw-shorts': problems.shorts } : {}),
      ...(rate.trim() && !transporter && !who.trim() ? { 'tw-rate': TRANSPORTER_MESSAGE } : {}),
    },
  };

  function next() {
    if (step !== 'review') {
      const after = sequence[sequence.indexOf(step) + 1] ?? 'review';
      return wizard.advance(checks[step], after, 'review');
    }
    for (const name of sequence) {
      if (name === 'review' || !Object.keys(checks[name]).length) continue;
      wizard.show(name);
      return wizard.setErrors(checks[name]);
    }
    onSave({
      delivered: delivered.trim(),
      transporter: who.trim(),
      rate: rate.trim(),
      shorts: keptShorts,
    });
  }

  const actions = <WizardActions wizard={wizard} onContinue={next} />;

  return (
    <WizardCard>
      <form
        className="form-stack"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          next();
        }}
      >
        {step === 'delivered' ? (
          <WizardStep wizard={wizard} title="How many litres were delivered?">
            <Field
              id="tw-delivered"
              label="Litres delivered"
              hint="Leave blank if it has not arrived yet."
              error={errors['tw-delivered']}
              optional
            >
              <input
                id="tw-delivered"
                inputMode="decimal"
                autoComplete="off"
                value={delivered}
                onChange={(event) => setDelivered(event.target.value)}
              />
            </Field>
            {actions}
          </WizardStep>
        ) : null}
        {step === 'who' ? (
          <WizardStep wizard={wizard} title="Who carried it?">
            <TransporterField
              id="tw-who"
              transporters={transporters}
              value={who}
              onChange={setWho}
            />
            {actions}
          </WizardStep>
        ) : null}
        {step === 'price' ? (
          <WizardStep wizard={wizard} title="What does transport cost?" hint="Optional.">
            <TransportFields
              id="tw"
              rate={rate}
              onRate={setRate}
              shorts={shorts}
              onShorts={setShorts}
              received={arrived}
              error={errors['tw-rate']}
              shortsError={errors['tw-shorts']}
            />
            {actions}
          </WizardStep>
        ) : null}
        {step === 'review' ? (
          <WizardStep wizard={wizard} title="Check the transport" hint={WIZARD_REVIEW_HINT}>
            <WizardSummary>
              {asksDelivered ? (
                <WizardSummaryRow
                  label="Litres delivered"
                  onChange={() => wizard.change('delivered')}
                >
                  {delivered.trim() ? `${litresText(delivered.trim())} L` : 'Not given'}
                </WizardSummaryRow>
              ) : null}
              <WizardSummaryRow
                label="Transporter"
                {...(transporter ? {} : { onChange: () => wizard.change('who') })}
              >
                {transporter ?? (who.trim() || 'Not given')}
              </WizardSummaryRow>
              <WizardSummaryRow label="Price per litre" onChange={() => wizard.change('price')}>
                {rate.trim() || 'Not given'}
              </WizardSummaryRow>
              <WizardSummaryRow label="Shorts / losses" onChange={() => wizard.change('price')}>
                {keptShorts || 'None'}
              </WizardSummaryRow>
              <WizardSummaryRow label="Transport charge">
                {transportSummary(arrived, rate, keptShorts) ?? 'Not given'}
              </WizardSummaryRow>
            </WizardSummary>
            {error ? <ErrorState title="Could not save" message={error} /> : null}
            <WizardActions wizard={wizard} onContinue={next} continueLabel="Save" busy={busy} />
          </WizardStep>
        ) : null}
      </form>
    </WizardCard>
  );
}
