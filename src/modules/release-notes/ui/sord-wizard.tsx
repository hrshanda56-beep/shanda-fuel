'use client';

import { useState } from 'react';
import { DiscardScope, useDiscardGuard } from '@/design-system/discard-guard';
import { Field, FieldError, NumericInput } from '@/design-system/primitives';
import {
  useWizard,
  WIZARD_REVIEW_HINT,
  WizardActions,
  WizardCard,
  WizardChoice,
  WizardChoices,
  WizardNotice,
  WizardStep,
} from '@/design-system/wizard';
import { friendlyDate } from '../../sales-documents/format';
import { plainQuantity } from '../memo-refs';
import type { ReleaseNoteFuelOption } from '../queries';
import { litresText, sordKey } from '../sord';
import type { NoicSordScreen, WaitingMemoLine } from '../sord-queries';
import { ReviewLine, ReviewSection } from './note-review-parts';
import { useReleaseNoteCommand } from './use-release-note-command';

type Step = 'line' | 'number' | 'litres' | 'depot' | 'date' | 'review';

const DECIMAL = /^\d{1,12}(\.\d{1,3})?$/;
const OTHER = '__other__';

/** The saved spelling of a depot, so "MSASA" on a memo picks the "Msasa" choice. */
const depotChoice = (locations: string[], name: string): string =>
  locations.find((item) => item.trim().toLowerCase() === name.trim().toLowerCase()) ?? OTHER;

/** Records NOIC's reply to a memo line, one question at a time. */
export function SordWizard({
  tenantId,
  legalEntityId,
  screen,
  fuels,
  locations,
  today,
  initialLineId,
  onCancel,
  onSaved,
}: {
  tenantId: string;
  legalEntityId: string;
  screen: NoicSordScreen;
  fuels: ReleaseNoteFuelOption[];
  locations: string[];
  today: string;
  /** Set when the person started from a line on a memo. */
  initialLineId: string | null;
  onCancel: () => void;
  onSaved: (id: string) => void;
}) {
  const command = useReleaseNoteCommand(tenantId);
  const first = screen.waiting.find((line) => line.memoLineId === initialLineId) ?? null;

  /** What the memo line already tells us, ready to be checked against NOIC's paper. */
  const from = (line: WaitingMemoLine | null) => {
    const choice = line ? depotChoice(locations, line.location) : '';
    return {
      memoLineId: line?.memoLineId ?? '',
      litres: line ? plainQuantity(line.waitingLitres) : '',
      depotChoice: choice,
      depotName: choice === OTHER ? (line?.location ?? '') : choice,
      productId:
        fuels.find((fuel) => fuel.productId === line?.productId)?.productId ??
        fuels.find((fuel) => fuel.name === line?.fuelType)?.productId ??
        '',
    };
  };
  const [answers, setAnswers] = useState(() => from(first));
  const [sordNumber, setSordNumber] = useState('');
  const [externalDocNo, setExternalDocNo] = useState('');
  const [sordDate, setSordDate] = useState(today);
  const [openReview, setOpenReview] = useState(true);
  const change = (patch: Partial<typeof answers>) => setAnswers((now) => ({ ...now, ...patch }));

  const line = screen.waiting.find((item) => item.memoLineId === answers.memoLineId) ?? null;
  const fuelType =
    fuels.find((fuel) => fuel.productId === answers.productId)?.name ?? line?.fuelType ?? '';
  const taken = screen.sords.some(
    (sord) => sord.status === 'RECORDED' && sordKey(sord.sordNumber) === sordKey(sordNumber),
  );
  const over =
    line !== null &&
    DECIMAL.test(answers.litres.trim()) &&
    Number(answers.litres) > Number(line.waitingLitres);

  const discard = useDiscardGuard();
  const sequence: readonly Step[] = ['line', 'number', 'litres', 'depot', 'date', 'review'];
  const wizard = useWizard<Step>({
    start: first ? 'number' : 'line',
    sequence,
    onCancel: discard.guard(onCancel),
  });
  const { step, errors } = wizard;

  const checks: Record<'line' | 'number' | 'litres' | 'depot' | 'date', Record<string, string>> = {
    line: line ? {} : { 'sord-line': 'Choose the memo line.' },
    number: !sordNumber.trim()
      ? { 'sord-number': 'Enter the S-ORD number.' }
      : taken
        ? { 'sord-number': 'That S-ORD number is already recorded' }
        : {},
    litres:
      DECIMAL.test(answers.litres.trim()) && Number(answers.litres) > 0
        ? {}
        : { 'sord-litres': 'Enter an amount above zero (up to 3 decimals).' },
    depot: !answers.depotName.trim()
      ? { 'sord-depot': 'Choose the depot.' }
      : fuelType
        ? {}
        : { 'sord-fuel': 'Choose the fuel type.' },
    date: sordDate ? {} : { 'sord-date': 'Choose the date.' },
  };

  function save() {
    for (const name of ['line', 'number', 'litres', 'depot', 'date'] as const) {
      if (Object.keys(checks[name]).length) {
        wizard.show(name);
        wizard.setErrors(checks[name]);
        return;
      }
    }
    void command.send(
      {
        commandType: 'RecordNoicSord',
        tenantId,
        legalEntityId,
        memoLineId: answers.memoLineId,
        sordNumber: sordNumber.trim(),
        sordDate,
        depotName: answers.depotName.trim(),
        productId: answers.productId || null,
        fuelType,
        litres: answers.litres.trim(),
        externalDocNo: externalDocNo.trim(),
      },
      (result) => onSaved(String(result.sordId)),
    );
  }

  function next() {
    if (step === 'review') return save();
    const after = sequence[sequence.indexOf(step) + 1] ?? 'review';
    return wizard.advance(checks[step], after, 'review');
  }

  const actions = <WizardActions wizard={wizard} onContinue={next} />;

  return (
    <DiscardScope discard={discard}>
      <WizardCard wide={step === 'review'}>
        <form
          className="form-stack"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            next();
          }}
        >
          {step === 'line' ? (
            <WizardStep
              wizard={wizard}
              title="Which request is NOIC replying to?"
              hint="Memo lines still waiting for an S-ORD number."
            >
              <WizardChoices label="Memo line">
                {screen.waiting.map((item) => (
                  <WizardChoice
                    key={item.memoLineId}
                    id={`sord-line-${item.memoLineId}`}
                    name="sord-line-choice"
                    checked={answers.memoLineId === item.memoLineId}
                    onPick={() => setAnswers(from(item))}
                    detail={`${item.supplierName} · ${item.releaseRef} · ${item.memoNumber}`}
                  >
                    {`${item.fuelType} · ${litresText(item.waitingLitres)} L · ${item.location}`}
                  </WizardChoice>
                ))}
              </WizardChoices>
              <FieldError id="sord-line-error" error={errors['sord-line']} />
              {actions}
            </WizardStep>
          ) : null}

          {step === 'number' ? (
            <WizardStep
              wizard={wizard}
              title="What is the S-ORD number?"
              hint="NOIC writes it as Receipt No."
            >
              <Field id="sord-number" label="S-ORD number" required error={errors['sord-number']}>
                <input
                  id="sord-number"
                  maxLength={40}
                  autoComplete="off"
                  value={sordNumber}
                  onChange={(event) => setSordNumber(event.target.value)}
                />
              </Field>
              <Field id="sord-external" label="External Document No." optional>
                <input
                  id="sord-external"
                  maxLength={40}
                  autoComplete="off"
                  value={externalDocNo}
                  onChange={(event) => setExternalDocNo(event.target.value)}
                />
              </Field>
              {actions}
            </WizardStep>
          ) : null}

          {step === 'litres' ? (
            <WizardStep wizard={wizard} title="How many litres does it hold?">
              <NumericInput
                id="sord-litres"
                label="Litres"
                required
                unit="L"
                value={answers.litres}
                error={errors['sord-litres']}
                onChange={(event) => change({ litres: event.target.value })}
              />
              {over ? (
                <div role="status">
                  <WizardNotice>This is more than the memo asked for.</WizardNotice>
                </div>
              ) : null}
              {actions}
            </WizardStep>
          ) : null}

          {step === 'depot' ? (
            <WizardStep wizard={wizard} title="Which depot and fuel?">
              <WizardChoices label="Depot">
                {locations.map((name, position) => (
                  <WizardChoice
                    key={name}
                    id={`sord-depot-${position}`}
                    name="sord-depot-choice"
                    checked={answers.depotChoice === name}
                    onPick={() => change({ depotChoice: name, depotName: name })}
                  >
                    {name}
                  </WizardChoice>
                ))}
                <WizardChoice
                  id="sord-depot-other"
                  name="sord-depot-choice"
                  checked={answers.depotChoice === OTHER}
                  onPick={() => change({ depotChoice: OTHER, depotName: '' })}
                >
                  Other
                </WizardChoice>
              </WizardChoices>
              {answers.depotChoice === OTHER ? (
                <Field id="sord-depot" label="Depot name" required error={errors['sord-depot']}>
                  <input
                    id="sord-depot"
                    maxLength={200}
                    autoComplete="off"
                    value={answers.depotName}
                    onChange={(event) => change({ depotName: event.target.value })}
                  />
                </Field>
              ) : (
                <FieldError id="sord-depot-error" error={errors['sord-depot']} />
              )}
              <WizardChoices label="Fuel type">
                {fuels.map((fuel) => (
                  <WizardChoice
                    key={fuel.productId}
                    id={`sord-fuel-${fuel.productId}`}
                    name="sord-fuel-choice"
                    checked={answers.productId === fuel.productId}
                    onPick={() => change({ productId: fuel.productId })}
                  >
                    {fuel.name}
                  </WizardChoice>
                ))}
              </WizardChoices>
              <FieldError id="sord-fuel-error" error={errors['sord-fuel']} />
              {actions}
            </WizardStep>
          ) : null}

          {step === 'date' ? (
            <WizardStep wizard={wizard} title="What date is on NOIC’s paper?">
              <Field id="sord-date" label="Date" required error={errors['sord-date']}>
                <input
                  id="sord-date"
                  type="date"
                  value={sordDate}
                  onChange={(event) => setSordDate(event.target.value)}
                />
              </Field>
              {actions}
            </WizardStep>
          ) : null}

          {step === 'review' ? (
            <WizardStep wizard={wizard} title="Check the S-ORD" hint={WIZARD_REVIEW_HINT}>
              <ReviewSection
                title="NOIC reply"
                peek={`${sordNumber} · ${answers.litres} L`}
                open={openReview}
                onToggle={() => setOpenReview((value) => !value)}
              >
                <ReviewLine label="Memo line" onChange={() => wizard.change('line')}>
                  {line ? `${line.supplierName} · ${line.releaseRef} · ${line.memoNumber}` : ''}
                </ReviewLine>
                <ReviewLine label="S-ORD number" onChange={() => wizard.change('number')}>
                  {sordNumber}
                </ReviewLine>
                <ReviewLine label="External Document No." onChange={() => wizard.change('number')}>
                  {externalDocNo || '—'}
                </ReviewLine>
                <ReviewLine label="Litres" onChange={() => wizard.change('litres')}>
                  {`${answers.litres} L`}
                </ReviewLine>
                <ReviewLine label="Depot" onChange={() => wizard.change('depot')}>
                  {answers.depotName}
                </ReviewLine>
                <ReviewLine label="Fuel type" onChange={() => wizard.change('depot')}>
                  {fuelType}
                </ReviewLine>
                <ReviewLine label="Date" onChange={() => wizard.change('date')}>
                  {friendlyDate(sordDate)}
                </ReviewLine>
              </ReviewSection>
              {over ? <WizardNotice>This is more than the memo asked for.</WizardNotice> : null}
              {command.error ? <p role="alert">{command.error}</p> : null}
              <WizardActions
                wizard={wizard}
                onContinue={next}
                continueLabel="Save S-ORD"
                busy={command.busy}
              />
            </WizardStep>
          ) : null}
          {command.stepUp}
        </form>
      </WizardCard>
      {discard.dialog}
    </DiscardScope>
  );
}
